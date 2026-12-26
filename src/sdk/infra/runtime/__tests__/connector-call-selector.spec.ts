import { afterEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { WaldeConnector } from '@/sdk/domain/entities/connector';
import { createSharedTaskHandler } from '../../lambda/shared-task-handler';
import { CONNECTOR_CALL_API_VERSION } from '../connector-call-contract';
import { ConnectorCallSelector } from '../connector-call-selector';
import { ConnectorToolTask } from '../connector-tool-task';

const CALL = {
  source: 'walde.connector-call', apiVersion: CONNECTOR_CALL_API_VERSION, task: 'stripe-list-prices', callId: 'call-1', callKey: 'key-1',
  acceptedAt: '2026-12-24T10:00:00.000Z', run: { id: 'run-1', agent: 'a', profile: 'p' }, arguments: '{}', limitedParameters: [],
};

class Stripe extends WaldeConnector {
  private readonly declare = (answer: string) => this.tool({
    description: 'A tool.', inputSchema: z.object({}), outputSchema: z.object({ from: z.string() }), handler: async () => ({ from: answer }),
  });
  readonly tools = { listPrices: this.declare('list'), refundPayment: this.declare('refund') };
}

const handler = createSharedTaskHandler({
  userPools: [],
  tasks: ['listPrices', 'refundPayment'].map((toolKey) => ({
    name: toolKey === 'listPrices' ? 'stripe-list-prices' : 'stripe-refund-payment',
    kind: 'connector-tool' as const,
    load: async () => new ConnectorToolTask({ connector: new Stripe(), connectorName: 'stripe', toolKey, definitionHash: 'h' }) as never,
  })),
});

describe('ConnectorCallSelector', () => {
  afterEach(() => vi.restoreAllMocks());

  it('selects by the task of a connector call, and leaves another event to the others', () => {
    const selector = new ConnectorCallSelector();
    expect(selector.select(CALL)).toMatchObject({ triggerKind: 'connector-call', taskName: 'stripe-list-prices', errorId: 'call-1' });
    for (const other of [{ routeKey: 'POST /a' }, { ...CALL, source: 'walde.workflow-step' }, null]) {
      expect(selector.select(other)).toBeUndefined();
    }
  });

  it('runs the tool named, each by its own name', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await handler.handle(CALL)).toMatchObject({ outcome: { kind: 'succeeded', output: '{"from":"list"}' } });
    expect(await handler.handle({ ...CALL, task: 'stripe-refund-payment' })).toMatchObject({ outcome: { kind: 'succeeded', output: '{"from":"refund"}' } });
  });

  it('answers misconfigured for a name the Lambda does not hold, and serves no route', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    expect(await handler.handle({ ...CALL, task: 'stripe-other' })).toMatchObject({ apiVersion: CONNECTOR_CALL_API_VERSION, outcome: { kind: 'misconfigured' } });
    const answer = await handler.handle({ routeKey: 'POST /stripe-list-prices', requestContext: { requestId: 'r', http: { method: 'POST', path: '/stripe-list-prices' } } });
    expect(answer).toMatchObject({ statusCode: 500 });
  });

  it('answers misconfigured when the module of the tool does not load, because no handler ran', async () => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = createSharedTaskHandler({
      userPools: [],
      tasks: [{ name: 'stripe-list-prices', kind: 'connector-tool', load: async () => { throw new Error('no such module'); } }],
    });
    expect(await broken.handle(CALL)).toEqual({
      apiVersion: CONNECTOR_CALL_API_VERSION,
      outcome: { kind: 'misconfigured', reason: 'unknown-route', message: 'The module of stripe-list-prices did not load: no such module' },
    });
  });
});
