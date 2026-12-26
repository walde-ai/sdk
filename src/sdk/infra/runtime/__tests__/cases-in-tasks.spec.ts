import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { bindOwnCase } from '@/sdk/domain/entities/case/own-case';
import { bindTaskOfToolCall } from '@/sdk/domain/entities/case/task-of-tool-call';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { WaldeFeed } from '@/sdk/domain/entities/feed';
import { WaldeCases } from '@/sdk/domain/entities/grant/case-grant';
import { WaldeTask } from '@/sdk/domain/entities/task';
import type { ScheduleTriggerSource } from '@/sdk/domain/entities/task-invocation';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeToolContext } from '@/sdk/domain/entities/tool-context';
import { WaldeCaseAccessError, WaldeUsageError } from '@/sdk/domain/errors';
import type { ITaskCaseRepository, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import { resetDefaultWaldeTaskCaseRepositoryFactory, setDefaultWaldeTaskCaseRepositoryFactory } from '@/sdk/make-walde-cloud';

import { invokeTask, RecordingTaskLogger, simulateSchedule } from '../task-testing';
import { ToolRuntime } from '../tool-runtime';
import { createToolRun } from '../tool-testing';
import { LAMBDA_HOST, stepInvocation } from './workflow-step-fixtures';

const NOT_AVAILABLE = 'Cases are not available here. Push this task and call it on the site.';
const NIGHTLY = { [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined };
/** The context of a run that belongs to no case. */
const tick = () => simulateSchedule({ triggerId: NIGHTLY.id }).context;
const Outcome = z.object({ outcome: z.string() });

/** Reads a case after other work got its turn, and answers what came of it. */
async function readCase(cloud: () => { case(address: { readonly reference: number }): { get(): { resolve(): Promise<{ isErr(): boolean; unwrapErr(): Error }> } } }): Promise<z.infer<typeof Outcome>> {
  await new Promise((later) => setTimeout(later, 1));
  const item = await cloud().case({ reference: 7 }).get().resolve();
  return { outcome: item.isErr() ? item.unwrapErr().message : 'read' };
}

class ReadCase extends WaldeTask<undefined, z.infer<typeof Outcome>, ScheduleTriggerSource> {
  readonly triggers = [NIGHTLY];
  readonly inputSchema = WaldeInput.none();
  readonly outputSchema = Outcome;
  readonly permissions = [WaldeCases.grant().read()];

  async handler(): Promise<z.infer<typeof Outcome>> {
    return await readCase(() => this.cloud());
  }
}

class LookUpCase extends WaldeTool<unknown, z.infer<typeof Outcome>> {
  readonly description = 'Looks up a case.';
  readonly inputSchema = z.object({});
  readonly outputSchema = Outcome;
  readonly permissions = [WaldeCases.grant().read()];

  async handler(): Promise<z.infer<typeof Outcome>> {
    return await readCase(() => this.cloud());
  }
}

class CaseNews extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = Outcome;
  readonly auth = WaldeAuth.public();
  readonly permissions = [WaldeCases.grant().read()];

  async authorize(): Promise<boolean> {
    return (await readCase(() => this.cloud())).outcome === 'read';
  }
}

describe('the cases of the site in the code of a task', () => {
  let invocations: TaskCaseInvocation[];

  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    invocations = [];
    const cases = { onCase: async () => ({ id: 'case-1', reference: 7, requester: { kind: 'none' } }) } as unknown as ITaskCaseRepository;
    setDefaultWaldeTaskCaseRepositoryFactory({
      create: (invocation) => {
        invocations.push(invocation);
        return cases;
      },
    });
  });
  afterEach(() => {
    resetDefaultWaldeTaskCaseRepositoryFactory();
    vi.restoreAllMocks();
  });

  const seen = (): readonly (readonly [string, string | null])[] => invocations.map(({ task, ownCase }) => [task, ownCase]);
  const handlerOf = (taskName: string) => createTaskHandler(new ReadCase(), { taskName, defaultTaskKind: 'task', userPools: [] });
  const step = (task: string, id: string) => stepInvocation({ task: { name: task, version: 1 }, case: { id, reference: 42 }, input: { kind: 'inline', value: {} } });

  it('are asked for in the name of the task and with the case of the step, also when two run at once in one process', async () => {
    const [refund, notify] = [handlerOf('refund'), handlerOf('notify')];
    const results = await Promise.all([refund.handle(step('refund', 'case-a'), LAMBDA_HOST), notify.handle(step('notify', 'case-b'), LAMBDA_HOST), refund.handle(step('refund', 'case-c'), LAMBDA_HOST)]);
    expect(results).toMatchObject(Array.from({ length: 3 }, () => ({ outcome: 'succeeded', output: { value: { outcome: 'read' } } })));
    expect([...seen()].sort()).toEqual([['notify', 'case-b'], ['refund', 'case-a'], ['refund', 'case-c']]);
  });

  it('are asked for without a case when the task runs for none', async () => {
    const context = tick();
    await invokeTask(new ReadCase(), { context, input: undefined });
    expect(seen()).toEqual([[context.execution.taskName, null]]);
  });

  it('end with the invocation: the signal is the one of the handler', async () => {
    const signals: AbortSignal[] = [];
    class Signalled extends ReadCase {
      override async handler(): Promise<z.infer<typeof Outcome>> {
        signals.push(this.context.signal);
        return await super.handler();
      }
    }
    await invokeTask(new Signalled(), { context: tick(), input: undefined });
    expect(invocations[0].signal).toBe(signals[0]);
  });

  describe('of a tool', () => {
    const contextOf = (): WaldeToolContext => ({ logger: new RecordingTaskLogger(), signal: new AbortController().signal, run: createToolRun() });
    const invoke = async (context: WaldeToolContext) => await new ToolRuntime({ toolName: 'look_up_case' }).invoke(new LookUpCase(), {}, context);

    it('are asked for in the name of the task and with the case that this one call belongs to', async () => {
      const [chat, first, second] = [contextOf(), contextOf(), contextOf()];
      bindTaskOfToolCall(chat, 'walde-chat-support');
      [first, second].forEach((context) => bindTaskOfToolCall(context, 'walde-step-classify'));
      bindOwnCase(first, 'case-a');
      bindOwnCase(second, 'case-b');

      const outcomes = await Promise.all([chat, first, second].map(invoke));

      expect(outcomes).toMatchObject(Array.from({ length: 3 }, () => ({ kind: 'succeeded', output: { outcome: 'read' } })));
      expect(seen()).toEqual([['walde-chat-support', null], ['walde-step-classify', 'case-a'], ['walde-step-classify', 'case-b']]);
      expect(invocations.map(({ signal }) => signal)).toEqual([chat, first, second].map(({ signal }) => signal));
    });

    it('are not there for a call that no agent made, not even in the name of the task around it', async () => {
      const outcomes: unknown[] = [];
      class Host extends ReadCase {
        override async handler(): Promise<z.infer<typeof Outcome>> {
          outcomes.push(await invoke(contextOf()));
          return { outcome: 'done' };
        }
      }
      await invokeTask(new Host(), { context: tick(), input: undefined });
      expect(outcomes).toMatchObject([{ kind: 'succeeded', output: { outcome: NOT_AVAILABLE } }]);
      expect(invocations).toEqual([]);
    });
  });

  it('are asked for by the gate of the feeds in its own name', async () => {
    expect(await new CaseNews().authorize()).toBe(true);
    expect(seen()).toEqual([['walde-feed-gate', null]]);
  });

  it('are not there outside an invocation', async () => {
    expect(await new ReadCase().handler()).toEqual({ outcome: NOT_AVAILABLE });
    expect(invocations).toEqual([]);
  });

  it('are not there on a machine that the platform does not run, and a missing grant is said first', async () => {
    resetDefaultWaldeTaskCaseRepositoryFactory();
    const errors: Error[] = [];
    class Wrong extends ReadCase {
      override async handler(): Promise<z.infer<typeof Outcome>> {
        const cloud = this.cloud() as unknown as { case(address: object): Record<'get' | 'reopen', (params?: object) => { resolve(): Promise<{ unwrapErr(): Error }> }> };
        errors.push((await cloud.case({ reference: 7 }).get().resolve()).unwrapErr());
        errors.push((await cloud.case({ reference: 7 }).reopen({ reason: 'Replied' }).resolve()).unwrapErr());
        return { outcome: 'done' };
      }
    }
    await invokeTask(new Wrong(), { context: tick(), input: undefined });
    expect(errors[0]).toBeInstanceOf(WaldeUsageError);
    expect(errors[0].message).toBe(NOT_AVAILABLE);
    expect(errors[1]).toBeInstanceOf(WaldeCaseAccessError);
  });
});
