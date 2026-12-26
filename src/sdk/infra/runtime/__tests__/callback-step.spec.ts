import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { StepResultV1 } from '@/sdk/contracts/workflow-step/v1/step-result-v1';
import type { WaldeCompletionToken } from '@/sdk/domain/entities/workflow/completion-token';
import { WaldeCallbackStep } from '@/sdk/domain/entities/workflow/walde-callback-step';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';

import { invokeTask, simulateSchedule, simulateWorkflowStep } from '../task-testing';
import { LAMBDA_HOST, STEP_EVENT_ID, stepInvocation } from './workflow-step-fixtures';

const TOKEN = `wct_${'a1-_'.repeat(10)}xyz`;
const CALLBACK = { token: TOKEN, url: `https://api.walde.ai/v1/workflow-steps/complete/${TOKEN}` };

interface Request {
  readonly sku: string;
}
interface Quote {
  readonly priceCents: number;
}

type Send = (input: Request, token: WaldeCompletionToken, step: RequestQuote) => Promise<unknown>;

class RequestQuote extends WaldeCallbackStep<Request, Quote> {
  readonly inputSchema = z.object({ sku: z.string() });
  readonly outputSchema = z.object({ priceCents: z.number() });

  constructor(private readonly onSend: Send = async () => undefined) {
    super();
  }

  async send(input: Request, token: WaldeCompletionToken): Promise<void> {
    await this.onSend(input, token, this);
  }

  /** What `this.context` holds, which only a subclass can read. */
  contextNow(): unknown {
    return this.context;
  }
}

describe('WaldeCallbackStep', () => {
  let lines: string[];

  beforeEach(() => {
    lines = [];
    const keep = (...written: unknown[]): void => { lines.push(written.map((part) => (typeof part === 'string' ? part : inspect(part))).join(' ')); };
    for (const method of ['log', 'info', 'warn', 'error'] as const) {
      vi.spyOn(console, method).mockImplementation(keep);
    }
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** One attempt as the engine starts it. */
  const attempt = async (send: Send, overrides: Parameters<typeof stepInvocation>[0] = {}): Promise<StepResultV1> => {
    const handler = createTaskHandler(new RequestQuote(send) as never, { taskName: 'create-order', defaultTaskKind: 'task', userPools: [] });
    const invocation = stepInvocation({ input: { kind: 'inline', value: { sku: 'A-1' } }, callback: CALLBACK, ...overrides });
    return (await handler.handle(invocation, LAMBDA_HOST)) as StepResultV1;
  };

  it('sends its input with the token and the address of the attempt, and reports an empty output', async () => {
    const send = vi.fn<Send>(async (_input, { value, callbackUrl }) => {
      expect([value, callbackUrl]).toEqual([TOKEN, CALLBACK.url]);
    });
    await expect(attempt(send)).resolves.toMatchObject({ outcome: 'succeeded', output: { kind: 'inline', value: {} }, error: null });
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0][0]).toEqual({ sku: 'A-1' });
  });

  it.each([{ priceCents: 5 }, 'text', undefined])('ignores what send returns: %j', async (returned) => {
    await expect(attempt(async () => returned)).resolves.toMatchObject({ outcome: 'succeeded', output: { value: {} } });
  });

  it('gives two attempts at once their own tokens', async () => {
    const seen: string[] = [];
    const step = new RequestQuote(async (_input, token) => {
      await new Promise((resolve) => { setTimeout(resolve, 5); });
      seen.push(token.value);
    });
    const handler = createTaskHandler(step as never, { taskName: 'create-order', defaultTaskKind: 'task', userPools: [] });
    await Promise.all(['wct_one', 'wct_two'].map((token) =>
      handler.handle(stepInvocation({ input: { kind: 'inline', value: { sku: 'A-1' } }, callback: { token, url: 'https://api.walde.ai' } }), LAMBDA_HOST)));
    expect(seen.sort()).toEqual(['wct_one', 'wct_two']);
  });

  describe('the token', () => {
    it.each<[string, (token: WaldeCompletionToken) => string]>([
      ['as a text', (token) => String(token)],
      ['as JSON', (token) => JSON.parse(JSON.stringify(token)) as string],
      ['in the console', (token) => inspect(token)],
    ])('is masked %s', async (_, shown) => {
      let text = '';
      await attempt(async (_input, token) => { text = shown(token); });
      expect(text).toBe('[completion token]');
    });

    it('is on no copy of the object, not in the context, and in no line that the runtime logs', async () => {
      let found = '';
      await attempt(async (_input, token, step) => {
        found = [{ ...token }, step, step.contextNow()].map((value) => inspect(value, { depth: 9, showHidden: true })).join('\n');
      });
      expect(found).toContain(STEP_EVENT_ID);
      expect(found).not.toContain('wct_');
      expect(lines.join('\n')).toContain('Task succeeded');
      expect(lines.join('\n')).not.toContain('wct_');
    });

    it('is masked in the message of a failure, before that is cut', async () => {
      const result = await attempt(async (_input, { callbackUrl }) => { throw new Error(`${'x'.repeat(1_940)}${callbackUrl} is not reachable`); });
      expect(result.error?.code).toBe('handler-error');
      expect(result.error?.message).toContain('/complete/[complet');
      expect(result.error?.message).not.toContain('wct_');
      const line = lines.find((text) => text.includes('Task failed'));
      expect(line).toContain('/complete/[completion token] is not reachable');
      expect(line).toContain('errorStack');
      expect(lines.join('\n')).not.toContain('wct_');
    });
  });

  it('shows no token of the error that caused a failure, neither in the result nor in the log', async () => {
    const result = await attempt(async (_input, { callbackUrl }) => { throw new TypeError('fetch failed', { cause: new Error(`cannot reach ${callbackUrl}`) }); });
    expect(result.error).toEqual({ code: 'handler-error', message: 'fetch failed' });
    expect(lines.join('\n')).toContain('fetch failed');
    expect(lines.join('\n')).not.toContain('wct_');
  });

  describe('cannot run', () => {
    it.each([null, undefined])('without a token: %s', async (callback) => {
      const send = vi.fn<Send>();
      const result = await attempt(send, { callback: callback as never });
      expect(result).toMatchObject({
        outcome: 'failed',
        startedAt: null,
        error: { code: 'misconfigured', message: 'Callback step create-order cannot run, because its message has no completion token.' },
      });
      expect(send).not.toHaveBeenCalled();
    });

    it('by any other trigger', async () => {
      const send = vi.fn<Send>();
      const outcome = await invokeTask(new RequestQuote(send) as never, { ...simulateSchedule({ triggerId: 'nightly', taskName: 'request-quote' }), input: { sku: 'A-1' } });
      expect(outcome).toMatchObject({ kind: 'misconfigured', reason: 'unauthorized-trigger', message: 'Callback step request-quote runs only as a step of a workflow.' });
      expect(send).not.toHaveBeenCalled();
    });
  });

  it('refuses an input that does not fit, before send', async () => {
    const send = vi.fn<Send>();
    await expect(attempt(send, { input: { kind: 'inline', value: {} } })).resolves.toMatchObject({ outcome: 'failed', error: { code: 'invalid-input' } });
    expect(send).not.toHaveBeenCalled();
  });

  describe('its handler', () => {
    it('stays the sealed one beside a method of the same name', async () => {
      const replaced = vi.fn();
      class Untyped extends (RequestQuote as unknown as new () => object) {
        handler(): void {
          replaced();
        }
      }
      const outcome = await invokeTask(new Untyped() as never, simulateWorkflowStep({ input: { sku: 'A-1' }, step: 'requestQuote' }));
      expect(outcome).toMatchObject({ kind: 'succeeded', output: {} });
      expect(replaced).not.toHaveBeenCalled();
    });

    it('cannot be set', () => {
      expect(() => { (new RequestQuote() as unknown as { handler: unknown }).handler = async (): Promise<void> => undefined; }).toThrow(TypeError);
    });
  });

  it('runs in a test with the token of simulateWorkflowStep', async () => {
    const seen: WaldeCompletionToken[] = [];
    const outcome = await invokeTask(new RequestQuote(async (_input, token) => { seen.push(token); }), simulateWorkflowStep({ input: { sku: 'A-1' }, step: 'requestQuote' }));
    expect(outcome).toMatchObject({ kind: 'succeeded', output: {} });
    expect(seen[0].value).toMatch(/^wct_[A-Za-z0-9_-]{43}$/);
    expect(seen[0].callbackUrl).toBe(`https://api.example.com/v1/workflow-steps/complete/${seen[0].value}`);
  });

  it('is not stopped by the timeout of its step, which limits the wait and not send', async () => {
    const step = new RequestQuote(async () => { await new Promise((resolve) => { setTimeout(resolve, 20); }); });
    const params = simulateWorkflowStep({ input: { sku: 'A-1' }, step: 'requestQuote' });
    const outcome = await invokeTask(step, { ...params, stepTimeout: { seconds: 1, endsAt: Date.now() - 5_000 } });
    expect(outcome).toMatchObject({ kind: 'succeeded' });
  });
});
