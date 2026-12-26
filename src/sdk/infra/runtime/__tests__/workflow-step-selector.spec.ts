import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { createSharedTaskHandler } from '../../lambda/shared-task-handler';
import { WorkflowStepSelector } from '../workflow-step-selector';
import { LAMBDA_HOST, STEP_EVENT_ID, stepInvocation } from './workflow-step-fixtures';

class CreateOrder extends WaldeApi<{ item: string }, { from: string; item: string }> {
  readonly inputSchema = z.object({ item: z.string() });
  readonly outputSchema = z.object({ from: z.string(), item: z.string() });
  readonly auth = WaldeAuth.groups('admin');

  async handler({ item }: { item: string }): Promise<{ from: string; item: string }> {
    return { from: this.context.execution.taskName, item };
  }
}

/** An API that anybody may call and that answers its input. */
class Echo extends WaldeApi<unknown, { input: unknown }> {
  readonly inputSchema = WaldeInput.unknown();

  async handler(input: unknown): Promise<{ input: unknown }> {
    return { input };
  }
}

const handler = createSharedTaskHandler({
  userPools: [],
  tasks: [
    { name: 'create-order', kind: 'api', routeName: 'orders', load: async () => new CreateOrder() },
    { name: 'ship-order', kind: 'api', routeName: 'ship-order', load: async () => new CreateOrder() },
    { name: 'echo', kind: 'api', routeName: 'echo', load: async () => new Echo() },
    { name: 'broken', kind: 'task', load: async () => { throw new Error('no such module'); } },
  ],
});

const stepOf = (name: string): object => stepInvocation({ task: { name, version: 1 } });
const place = { attemptId: `${STEP_EVENT_ID}.2`, startedAt: null, runtime: { kind: 'lambda', name: LAMBDA_HOST.functionName }, logs: { requestId: 'req-1' } };

describe('WorkflowStepSelector', () => {
  beforeEach(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('selects by the name of the task in the message, and leaves another event to the others', () => {
    const selector = new WorkflowStepSelector();
    expect(selector.select(stepInvocation(), LAMBDA_HOST)).toMatchObject({ triggerKind: 'workflow-step', taskName: 'create-order', errorId: STEP_EVENT_ID });
    for (const other of [null, { routeKey: 'POST /a', body: JSON.stringify(stepInvocation()) }, { ...stepInvocation(), waldeInvocation: 'trigger' }]) {
      expect(selector.select(other, LAMBDA_HOST)).toBeUndefined();
    }
  });

  it('runs the task named, an API without its auth check, each by its own name', async () => {
    for (const name of ['create-order', 'ship-order']) {
      expect(await handler.handle(stepOf(name), LAMBDA_HOST)).toMatchObject({ outcome: 'succeeded', output: { kind: 'inline', value: { from: name, item: 'pizza' } } });
    }
  });

  it('never takes a request for a step, whatever its body says', async () => {
    const input = stepOf('ship-order');
    const request = { routeKey: 'POST /echo', body: JSON.stringify(input), requestContext: { requestId: 'r-1', http: { method: 'POST', path: '/echo' } } };
    for (const event of [request, { ...request, waldeInvocation: 'workflow-step' }]) {
      const answer = (await handler.handle(event, LAMBDA_HOST)) as { statusCode: number; body: string };
      expect(answer.statusCode).toBe(200);
      expect(JSON.parse(answer.body)).toMatchObject({ payload: { input } });
    }
  });

  it('answers misconfigured for a name the Lambda does not hold, and for a module that does not load', async () => {
    expect(await handler.handle(stepOf('refund-order'), LAMBDA_HOST)).toMatchObject({
      ...place, outcome: 'failed', output: null,
      error: { code: 'misconfigured', message: 'The shared Lambda of create-order, ship-order, echo, broken runs no task for this invocation.' },
    });
    expect(await handler.handle(stepOf('broken'), LAMBDA_HOST)).toMatchObject({
      ...place, outcome: 'failed', error: { code: 'misconfigured', message: 'The module of broken did not load: no such module' },
    });
  });
});
