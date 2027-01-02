import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bindOwnCase } from '@/sdk/domain/entities/case/own-case';
import { bindTaskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { WaldeStaff } from '@/sdk/domain/entities/grant/walde-staff-grant';
import type { WaldeStaffNotificationParams } from '@/sdk/domain/entities/staff-notification';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { ScheduleTriggerSource, WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeStaffAccessError, WaldeStaffNotificationError, WaldeUsageError } from '@/sdk/domain/errors';
import type { WaldeCloudStaffOperations } from '@/sdk/domain/ports/in/cloud-walde-staff-operations';
import type { StaffNotification, StaffNotificationInvocation } from '@/sdk/domain/ports/out/staff-notification-gateway';
import { resetDefaultStaffNotificationGatewayFactory, setDefaultStaffNotificationGatewayFactory } from '@/sdk/make-walde-cloud';

import { invokeTask, RecordingTaskLogger, simulateSchedule, simulateWorkflowStep } from '../task-testing';
import { ToolRuntime } from '../tool-runtime';
import { createToolRun } from '../tool-testing';

const NIGHTLY = { [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined };
const STOPPED = { title: 'Import stopped', body: 'One column is new.' };
const CASE = '01JZ8F2M4N6P8Q0R2S4T6V8W0X';
type Work = (staff: WaldeCloudStaffOperations) => Promise<void>;

describe("Walde's staff in the code of a task", () => {
  let sent: (StaffNotification & StaffNotificationInvocation)[];
  let fail: Error | null;

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    [sent, fail] = [[], null];
    setDefaultStaffNotificationGatewayFactory({
      create: (invocation) => ({
        notify: async (notification) => {
          sent.push({ ...notification, ...invocation });
          if (fail !== null) throw fail;
          return { notificationId: `n-${sent.length}` };
        },
      }),
    });
  });
  afterEach(() => {
    resetDefaultStaffNotificationGatewayFactory();
    vi.restoreAllMocks();
  });

  /** Runs `work` in an invocation. The same id stands for the same event, delivered again. */
  const run = async (work: Work, { id = 'event-1', taskName = 'check-import', permissions = [WaldeStaff.grant().notify()] as readonly unknown[] } = {}): Promise<void> => {
    class CheckImport extends WaldeTask<undefined, void, ScheduleTriggerSource> {
      readonly triggers = [NIGHTLY];
      readonly inputSchema = WaldeInput.none();
      readonly permissions = permissions as never;
      async handler(): Promise<void> {
        await work((this.cloud() as unknown as { waldeStaff(): WaldeCloudStaffOperations }).waldeStaff());
      }
    }
    const simulated = simulateSchedule({ triggerId: NIGHTLY.id, taskName }).context;
    const context = { ...simulated, event: { ...simulated.event, id } };
    await invokeTask(new CheckImport(), { context, input: undefined });
  };
  const tell = (notification: WaldeStaffNotificationParams = STOPPED): Work => async (staff) => void await staff.notify(notification).resolve();
  const both = (...works: readonly Work[]): Work => async (staff) => { for (const work of works) await work(staff); };
  const keys = () => sent.map(({ key }) => key);
  const errorOf = async (notification: unknown, options = {}): Promise<WaldeError> => {
    let error: WaldeError | null = null;
    await run(async (staff) => { error = (await staff.notify(notification as WaldeStaffNotificationParams).resolve()).unwrapErr(); }, options);
    return error!;
  };

  it('gets the text with the task and the execution, and answers with an id', async () => {
    let id = '';
    await run(async (staff) => { id = (await staff.notify(STOPPED).resolve()).unwrap().notificationId; });
    expect(id).toBe('n-1');
    expect(sent).toEqual([{ ...STOPPED, caseId: null, key: expect.any(String), task: 'check-import', executionId: expect.any(String) }]);
    expect(sent[0]!.executionId).not.toBe('');
  });

  it('gets the case of the running step, or the one that the code names, and hears once of a step that is tried again', async () => {
    class ReviewRefund extends WaldeTask<object, { readonly done: boolean }, WorkflowStepTriggerSource> {
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ done: z.boolean() });
      readonly permissions = [WaldeStaff.grant().notify()] as const;
      async handler(): Promise<{ readonly done: boolean }> {
        await both(tell(), tell({ ...STOPPED, case: { id: CASE } }))(this.cloud().waldeStaff());
        return { done: true };
      }
    }
    for (const attempt of [1, 2]) {
      expect(await invokeTask(new ReviewRefund(), simulateWorkflowStep({ step: 'review', input: {}, caseId: 'own-case', attempt }))).toMatchObject({ kind: 'succeeded' });
    }
    expect(sent.map(({ caseId }) => caseId)).toEqual(['own-case', CASE, 'own-case', CASE]);
    expect(keys().slice(2)).toEqual(keys().slice(0, 2));
  });

  it('has the same keys when the same work runs again, so that nobody is told twice', async () => {
    const work = both(tell({ ...STOPPED, title: 'Import started' }), tell(), tell());
    await run(work);
    await run(work);
    const [first, again] = [keys().slice(0, 3), keys().slice(3)];
    expect(again).toEqual(first);
    expect(new Set(first).size).toBe(3);
    // What the platform takes as a key.
    for (const key of first) expect(key).toMatch(/^[\w.:-]{1,200}$/);
  });

  it('has another key for another event, task, text and case', async () => {
    await run(both(tell(), tell({ ...STOPPED, title: 'Import late' }), tell({ ...STOPPED, body: 'Two columns are new.' }), tell({ ...STOPPED, case: { id: CASE } })));
    await run(tell(), { id: 'event-2' });
    await run(tell(), { taskName: 'archive' });
    expect(new Set(keys()).size).toBe(6);
  });

  it('keeps its key when the code tries a refused notification again', async () => {
    fail = new WaldeStaffNotificationError('rate-limited', 'No.', { retryAfterSeconds: 60 });
    await run(both(tell(), async () => { fail = null; }, tell(), tell()));
    const [refused, accepted, second] = keys();
    expect(accepted).toBe(refused);
    expect(second).not.toBe(accepted);
  });

  it('hears from a tool under the key of the call, which the agent repeats after an interruption', async () => {
    class Escalate extends WaldeTool<unknown, { readonly done: boolean }> {
      readonly description = "Tells Walde's staff.";
      readonly inputSchema = z.object({});
      readonly outputSchema = z.object({ done: z.boolean() });
      readonly permissions = [WaldeStaff.grant().notify()] as const;
      async handler(): Promise<{ readonly done: boolean }> {
        return { done: (await this.cloud().waldeStaff().notify(STOPPED).resolve()).isOk() };
      }
    }
    const toolRun = createToolRun();
    const call = async (callKey: string): Promise<void> => {
      const context: WaldeToolContext = { logger: new RecordingTaskLogger(), signal: new AbortController().signal, run: { ...toolRun, callKey } };
      bindTaskOfToolCall(context, 'walde-chat-support');
      bindOwnCase(context, 'own-case');
      expect(await new ToolRuntime({ toolName: 'escalate' }).invoke(new Escalate(), {}, context)).toMatchObject({ kind: 'succeeded', output: { done: true } });
    };
    await call('call-1');
    await call('call-1');
    await call('call-2');
    expect(sent.map(({ task, executionId, caseId }) => ({ task, executionId, caseId }))).toEqual(
      Array.from({ length: 3 }, () => ({ task: 'walde-chat-support', executionId: toolRun.id, caseId: 'own-case' })),
    );
    expect(keys()[1]).toBe(keys()[0]);
    expect(keys()[2]).not.toBe(keys()[0]);
  });

  it.each<readonly [string, unknown, string]>([
    ['without a title', { ...STOPPED, title: ' \n' }, 'the title is empty'],
    ['whose title is no text', { ...STOPPED, title: 7 }, 'the title must be a string'],
    ['with a long title', { ...STOPPED, title: 'a'.repeat(121) }, 'the title has more than 120 characters'],
    ['without a body', { ...STOPPED, body: '' }, 'the body is empty'],
    ['with a long body', { ...STOPPED, body: 'a'.repeat(4_001) }, 'the body has more than 4000 characters'],
    ['about a case without an id', { ...STOPPED, case: {} }, 'the case needs its id, such as { id: caseId }'],
  ])('refuses a notification %s before any request', async (_, notification, problem) => {
    const error = await errorOf(notification);
    expect(error).toBeInstanceOf(WaldeStaffNotificationError);
    expect(error).toMatchObject({ reason: 'invalid-notification', message: `waldeStaff().notify(): ${problem}.` });
    expect(sent).toEqual([]);
  });

  it('counts the characters that a person reads', async () => {
    await run(tell({ title: '\u{1F4E6}'.repeat(120), body: STOPPED.body }));
    expect(sent).toHaveLength(1);
  });

  it('is refused before any request without the grant', async () => {
    const error = await errorOf(STOPPED, { permissions: [] });
    expect(error).toBeInstanceOf(WaldeStaffAccessError);
    expect(error.message).toBe("The handler CheckImport may not notify Walde's staff. Add WaldeStaff.grant().notify() to its readonly permissions.");
    expect(sent).toEqual([]);
  });

  it('is not there on a machine that the platform does not run', async () => {
    resetDefaultStaffNotificationGatewayFactory();
    const error = await errorOf(STOPPED);
    expect(error).toBeInstanceOf(WaldeUsageError);
    expect(error.message).toBe("Walde's staff cannot be notified from here. Run this task with walde dev, or push it and call it on the site.");
  });
});
