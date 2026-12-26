import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { StepInvocationV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';
import { WaldeTask } from '@/sdk/domain/entities/task';

import { LocalStepRunner, type LocalStepTask } from '../local-step-runner';

const seen: { signal?: AbortSignal; eventId?: string } = {};

function taskOf(work: (signal: AbortSignal) => Promise<{ total: number }>): LocalStepTask['taskConstructor'] {
  return class extends WaldeTask<{ count: number }, { total: number }> {
    readonly inputSchema = z.object({ count: z.number() });
    readonly outputSchema = z.object({ total: z.number() });
    async handler(): Promise<{ total: number }> {
      const { signal, event } = this.context;
      Object.assign(seen, { signal, eventId: event.id });
      return await work(signal);
    }
  } as unknown as LocalStepTask['taskConstructor'];
}

const invocation = {
  apiVersion: '2026-12-23', waldeInvocation: 'workflow-step', attemptId: 'run.sum.1.0.1', eventId: 'run.sum.1.0',
  task: { name: 'sum', version: 1 }, tenantId: 't', siteId: 's', executionId: 'run', workflow: 'adder', workflowVersion: 1,
  case: { id: 'case', reference: 1 }, step: 'sum', entry: 1, iteration: 0, attempt: 1,
  scheduledAt: new Date().toISOString(), deadline: new Date(Date.now() + 600_000).toISOString(), timeoutSeconds: null, callback: null,
  input: { kind: 'inline', value: { count: 1 } }, outputUpload: { url: 'http://localhost', fields: {}, keyPrefix: 'k', expiresAt: new Date().toISOString() },
} as unknown as StepInvocationV1;

describe('LocalStepRunner', () => {
  const runner = new LocalStepRunner({ userPools: [], debuggerAttached: () => false });
  const run = (work: Parameters<typeof taskOf>[0], { kind = 'dedicated', timeoutSeconds = 30, signal = new AbortController().signal, of = runner }: {
    kind?: LocalStepTask['runtime']['kind']; timeoutSeconds?: number; signal?: AbortSignal; of?: LocalStepRunner;
  } = {}) => of.run({ task: { taskConstructor: taskOf(work), defaultTaskKind: 'task', runtime: { kind, timeoutSeconds } }, invocation, signal });

  it('answers what the function of the task would return', async () => {
    expect(await run(async () => ({ total: 2 }))).toMatchObject({
      kind: 'answered',
      result: { attemptId: 'run.sum.1.0.1', outcome: 'succeeded', output: { kind: 'inline', value: { total: 2 } }, runtime: { kind: 'lambda', name: 'sum' } },
    });
    expect(seen.eventId).toBe('run.sum.1.0');
  });

  it('says that a job ran in a container', async () => {
    expect(await run(async () => ({ total: 2 }), { kind: 'job' })).toMatchObject({ result: { runtime: { kind: 'container' } } });
  });

  it('answers the error of a handler', async () => {
    expect(await run(async () => { throw new Error('no stock'); })).toMatchObject({ result: { outcome: 'failed', error: { code: 'handler-error', message: 'no stock' } } });
  });

  it('fires the signal of a function that is cancelled', async () => {
    const cancel = new AbortController();
    const running = run((signal) => new Promise((resolve) => signal.addEventListener('abort', () => resolve({ total: 0 }))), { signal: cancel.signal });
    setTimeout(() => cancel.abort(), 20);
    expect(await running).toMatchObject({ kind: 'answered' });
  });

  it('warns a function before its limit, and gives up one that goes on', async () => {
    expect(await run(() => new Promise(() => undefined), { timeoutSeconds: 0.1 })).toEqual({ kind: 'timed-out', timeoutSeconds: 0.1 });
    expect(seen.signal?.aborted).toBe(true);
  });

  it('applies no limit under a debugger', async () => {
    const debugged = new LocalStepRunner({ userPools: [], debuggerAttached: () => true });
    const slow = async (): Promise<{ total: number }> => await new Promise((resolve) => setTimeout(() => resolve({ total: 3 }), 150));
    expect(await run(slow, { timeoutSeconds: 0.05, of: debugged })).toMatchObject({ result: { outcome: 'succeeded' } });
  });
});
