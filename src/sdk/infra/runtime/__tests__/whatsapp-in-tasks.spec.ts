import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bindTaskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { WaldeWhatsApp } from '@/sdk/domain/entities/channel-connectors';
import { WaldeTask } from '@/sdk/domain/entities/task';
import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeWhatsAppTemplate } from '@/sdk/domain/entities/whatsapp-template';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeUsageError, WaldeWhatsAppAccessError, WaldeWhatsAppError } from '@/sdk/domain/errors';
import type { WaldeCloudWhatsAppOperations, WhatsAppNumberParams } from '@/sdk/domain/ports/in/cloud-whatsapp-operations';
import type { WhatsAppInvocation, WhatsAppSend } from '@/sdk/domain/ports/out/whatsapp-gateway';
import { resetDefaultWaldeWhatsAppGatewayFactory, setDefaultWaldeWhatsAppGatewayFactory } from '@/sdk/make-walde-cloud';

import { invokeTask, RecordingTaskLogger, simulateSchedule } from '../task-testing';
import { ToolRuntime } from '../tool-runtime';
import { createToolRun } from '../tool-testing';

const NIGHTLY = { [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined };
type Cloud = { whatsapp(params?: WhatsAppNumberParams): WaldeCloudWhatsAppOperations };
type Work = (cloud: Cloud) => Promise<void>;

class OrderReady extends WaldeWhatsAppTemplate {
  static readonly category = WaldeWhatsAppTemplate.UTILITY;
  static readonly variables = { name: 'Giulia', order: '4821' };
  static readonly body = { it: 'Ciao {{name}}, il tuo ordine {{order}} è pronto.' };
}

describe('WhatsApp in the code of a task', () => {
  let sent: (WhatsAppSend & Pick<WhatsAppInvocation, 'task'>)[];
  let fail: Error | null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    [sent, fail] = [[], null];
    setDefaultWaldeWhatsAppGatewayFactory({
      create: ({ task }) => ({
        send: async (message) => {
          sent.push({ ...message, task });
          if (fail !== null) throw fail;
          return { messageId: `wamid.${sent.length}` };
        },
        markRead: async () => undefined,
        fetchMedia: async () => ({ bytes: new Uint8Array(), mimeType: 'image/jpeg' }),
      }),
    });
  });
  afterEach(() => {
    resetDefaultWaldeWhatsAppGatewayFactory();
    vi.restoreAllMocks();
  });

  /** Runs `work` in an invocation. The same id stands for the same message, delivered again. */
  const run = async (work: Work, { id = 'event-1', taskName = 'answer', permissions = [WaldeWhatsApp.grant().send()] as readonly unknown[] } = {}): Promise<void> => {
    class Answer extends WaldeTask<undefined, void, ScheduleTriggerSource> {
      readonly triggers = [NIGHTLY];
      readonly inputSchema = WaldeInput.none();
      readonly permissions = permissions as never;
      async handler(): Promise<void> {
        await work(this.cloud() as unknown as Cloud);
      }
    }
    const { context } = simulateSchedule({ triggerId: NIGHTLY.id, taskName });
    await invokeTask(new Answer(), { context: { ...context, event: { ...context.event, id } }, input: undefined });
  };
  const say = (body: string, to = 'IT.1', params?: WhatsAppNumberParams): Work => async (cloud) => void await cloud.whatsapp(params).to(to).text(body).resolve();
  const both = (...works: readonly Work[]): Work => async (cloud) => { for (const work of works) await work(cloud); };
  const keys = () => sent.map(({ sendKey }) => sendKey);
  const errorOf = async (work: (cloud: Cloud) => Promise<{ isErr(): boolean; unwrapErr(): WaldeError }>, options = {}): Promise<WaldeError> => {
    let error: WaldeError | null = null;
    await run(async (cloud) => { error = (await work(cloud)).unwrapErr(); }, options);
    return error!;
  };

  it('goes out from the number "default", or from the one that the code names', async () => {
    await run(both(say('Yes'), say('Yes', '+393335550123', { number: 'bookings' })));
    expect(sent).toMatchObject([
      { task: 'answer', number: 'default', to: 'IT.1', content: { kind: 'text', body: 'Yes' } },
      { task: 'answer', number: 'bookings', to: '+393335550123' },
    ]);
  });

  it('has the same keys when the same work runs again, so that nothing goes out twice', async () => {
    const work = both(say('One moment'), say('Yes'), say('Yes'));
    await run(work);
    await run(work);
    const [first, again] = [keys().slice(0, 3), keys().slice(3)];
    expect(again).toEqual(first);
    expect(new Set(first).size).toBe(3);
    // What the platform takes as a key.
    for (const key of first) expect(key).toMatch(/^[\w.:-]{1,200}$/);
  });

  it('has another key for another event, task, number, customer and text', async () => {
    await run(both(say('Yes'), say('No'), say('Yes', 'IT.2'), say('Yes', 'IT.1', { number: 'bookings' })));
    await run(say('Yes'), { id: 'event-2' });
    await run(say('Yes'), { taskName: 'archive' });
    expect(new Set(keys()).size).toBe(6);
  });

  it('keeps its key when the code tries a failed send again', async () => {
    fail = new WaldeWhatsAppError('rate-limited', 'No.', { retryAfterSeconds: 6 });
    await run(both(say('Yes'), async () => { fail = null; }, say('Yes'), say('Yes')));
    const [refused, accepted, second] = keys();
    expect(accepted).toBe(refused);
    expect(second).not.toBe(accepted);
  });

  it('of a tool has the key of the call, which the agent repeats after an interruption', async () => {
    class Reply extends WaldeTool<unknown, { readonly done: boolean }> {
      readonly description = 'Answers the customer.';
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ done: z.boolean() });
      readonly permissions = [WaldeWhatsApp.grant().send()];
      async handler(): Promise<{ readonly done: boolean }> {
        return { done: (await this.cloud().whatsapp().to('IT.1').text('Yes').resolve()).isOk() };
      }
    }
    const call = async (callKey: string): Promise<void> => {
      const context: WaldeToolContext = { logger: new RecordingTaskLogger(), signal: new AbortController().signal, run: { ...createToolRun(), callKey } };
      bindTaskOfToolCall(context, 'walde-chat-support');
      expect(await new ToolRuntime({ toolName: 'reply' }).invoke(new Reply(), {}, context)).toMatchObject({ kind: 'succeeded', output: { done: true } });
    };
    await call('call-1');
    await call('call-1');
    await call('call-2');
    expect(sent.map(({ task }) => task)).toEqual(Array.from({ length: 3 }, () => 'walde-chat-support'));
    expect(keys()[1]).toBe(keys()[0]);
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  it('is a template of the project by its class, whatever the order of the values', async () => {
    const remind = (variables: { readonly name: string; readonly order: string }): Work => async (cloud) => {
      (await cloud.whatsapp().to('+393335550123').template(OrderReady, { language: 'it', variables }).resolve()).unwrap();
    };
    await run(remind({ name: 'Ada', order: '7' }));
    await run(remind({ order: '7', name: 'Ada' }));
    expect(sent[0]).toMatchObject({ to: '+393335550123', content: { kind: 'template', name: 'order-ready', language: 'it', variables: { name: 'Ada', order: '7' } } });
    expect(keys()[1]).toBe(keys()[0]);
  });

  it.each<readonly [unknown, unknown, string]>([
    [class {}, { language: 'it', variables: {} }, 'template() needs the class of a template, which extends WaldeWhatsAppTemplate.'],
    [OrderReady, { language: 'en', variables: {} }, 'template(): "OrderReady" has no text in "en", only in "it".'],
    [OrderReady, { language: 'it', variables: { name: 'Ada' } }, 'template(): "OrderReady" needs a value for the variable "order".'],
    [OrderReady, { language: 'it', variables: { name: 'Ada', order: '7', city: 'Rome' } }, 'template(): "OrderReady" has no variable "city", only "name", "order".'],
    [OrderReady, { language: 'it', variables: { name: 'Ada', order: '' } }, 'template(): the variable "order" is empty.'],
  ])('is refused before any request as the template %s with %j', async (template, params, message) => {
    expect(await errorOf(async (cloud) => await cloud.whatsapp().to('IT.1').template(template as typeof OrderReady, params as never).resolve())).toMatchObject({ reason: 'invalid-message', message });
    expect(sent).toEqual([]);
  });

  it('is refused before any request without a grant, a customer or a content', async () => {
    const forgotten = await errorOf(async (cloud) => await cloud.whatsapp().to('IT.1').text('Yes').resolve(), { permissions: [] });
    expect(forgotten).toBeInstanceOf(WaldeWhatsAppAccessError);
    expect(forgotten.message).toBe('The handler Answer does not grant send on WhatsApp, which whatsapp().to().text needs. Add WaldeWhatsApp.grant().send() to its readonly permissions.');
    expect(await errorOf(async (cloud) => await cloud.whatsapp().media('99').download().resolve(), { permissions: [] })).toBeInstanceOf(WaldeWhatsAppAccessError);
    expect(await errorOf(async (cloud) => await cloud.whatsapp().to('').text('Yes').resolve())).toMatchObject({ reason: 'invalid-message' });
    expect(await errorOf(async (cloud) => await cloud.whatsapp().to('IT.1').image({ url: 'a.jpg' }).resolve())).toMatchObject({ reason: 'invalid-message' });
    expect(sent).toEqual([]);
  });

  it('is not there on a machine that the platform does not run', async () => {
    resetDefaultWaldeWhatsAppGatewayFactory();
    const error = await errorOf(async (cloud) => await cloud.whatsapp().message('wamid.1').markRead().resolve());
    expect(error).toBeInstanceOf(WaldeUsageError);
    expect(error.message).toBe('WhatsApp is not available here. Run this task with walde dev, or push it and call it on the site.');
  });
});
