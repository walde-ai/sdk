import { describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { some, none } from '@/std';
import { WaldeConnector } from '@/sdk/domain/entities/connector';
import { WaldeEnv } from '@/sdk/domain/entities/environment';
import { createTaskHandler } from '../../lambda/walde-task-handler';
import { ConnectorCallInvocationAdapter } from '../connector-call-invocation-adapter';
import { CONNECTOR_CALL_API_VERSION, type ConnectorCallAnswer, type ConnectorCallInvocation } from '../connector-call-contract';
import { ConnectorToolTask } from '../connector-tool-task';
import { RecordingTaskLogger, invokeConnectorTool } from '../task-testing';

const SECRET = 'sk"live\\9';
const ENVIRONMENT = { STRIPE_SECRET_KEY: SECRET };
const RUN = { id: 'run-1', agent: 'refunds', profile: 'refunds-chat', callKey: 'key-1' };

const INPUT = z.object({ paymentId: z.string().trim(), amount: z.number().optional() });
const parseInput = (input: unknown): unknown => INPUT.safeParse(input);
let parse = parseInput;
let respond: (connector: Stripe) => unknown = () => ({ refundId: 're_1' });

class Stripe extends WaldeConnector {
  readonly environment = { STRIPE_SECRET_KEY: WaldeEnv.secret(), NOTE: WaldeEnv.secret().optional() };
  readonly tools = {
    refundPayment: this.tool({
      description: 'Refunds one payment.',
      inputSchema: { safeParse: (input: unknown) => parse(input) } as typeof INPUT,
      outputSchema: z.object({ refundId: z.string() }),
      handler: async () => respond(this) as { refundId: string },
    }),
  };
  secret(): string {
    return this.env().STRIPE_SECRET_KEY;
  }
  callKey(): string {
    return this.context.run.callKey;
  }
}

/** Runs the tool through the handler its Lambda exports. */
async function call(
  change: Partial<Record<keyof ConnectorCallInvocation, unknown>> = {},
  environment: Readonly<Record<string, string>> = ENVIRONMENT,
  loadSiteKeys: () => Promise<void> = async () => undefined,
  /** Runs between a first call, which loads the environment, and the one answered. */
  afterFirstCall?: () => void,
): Promise<{ answer: ConnectorCallAnswer; logger: RecordingTaskLogger }> {
  const logger = new RecordingTaskLogger();
  const read = (name: string) => (environment[name] === undefined ? none() : some(environment[name]));
  const task = new ConnectorToolTask({
    connector: new Stripe(), connectorName: 'stripe', toolKey: 'refundPayment', definitionHash: 'hash',
    configurationSource: { readVariable: read, readSecret: read, loadSiteKeys } as never,
  });
  const { callKey, ...run } = RUN;
  const handler = createTaskHandler(task as never, {
    taskName: 'stripe-refund-payment', defaultTaskKind: 'connector-tool', userPools: [], loggerFactory: () => logger,
  });
  const invocation = {
    source: 'walde.connector-call',
    apiVersion: CONNECTOR_CALL_API_VERSION,
    task: 'stripe-refund-payment',
    callId: 'call-1',
    callKey,
    acceptedAt: '2026-12-24T10:00:00.000Z',
    run,
    arguments: '{"paymentId":"pi_1","amount":40}',
    limitedParameters: [],
    ...change,
  };
  if (afterFirstCall !== undefined) {
    await handler.handle(invocation);
    afterFirstCall();
  }
  const answer = (await handler.handle(invocation)) as unknown as ConnectorCallAnswer;
  return { answer, logger };
}

const written = (logger: RecordingTaskLogger): string => JSON.stringify(logger.entries());

describe('ConnectorCallInvocationAdapter', () => {
  it('recognizes a payload by its source', () => {
    const adapter = new ConnectorCallInvocationAdapter('stripe-refund-payment');
    expect(adapter.canHandle({ source: 'walde.connector-call' })).toBe(true);
    for (const other of [null, 'text', [], {}, { source: 'walde.workflow-step' }, { routeKey: 'POST /a' }]) {
      expect(adapter.canHandle(other)).toBe(false);
    }
  });

  it('answers the JSON text of the parsed result', async () => {
    respond = (connector) => ({ refundId: connector.callKey(), internal: 'dropped' });
    const { answer } = await call();
    expect(answer).toEqual({ apiVersion: CONNECTOR_CALL_API_VERSION, outcome: { kind: 'succeeded', output: '{"refundId":"key-1"}', durationMs: expect.any(Number) } });
  });

  it('rejects arguments the schema refuses, with their issues, and does not run the handler', async () => {
    const handler = vi.fn();
    respond = handler;
    const { answer } = await call({ arguments: '{"paymentId":4}' });
    expect(answer.outcome).toMatchObject({ kind: 'rejected', reason: 'invalid-input', issues: [{ path: ['paymentId'], message: expect.any(String) }] });
    expect(handler).not.toHaveBeenCalled();
  });

  it('rejects a call whose schema throws, because the handler did not run', async () => {
    const handler = vi.fn();
    respond = handler;
    parse = () => { throw new Error('no such unit'); };
    try {
      const { answer, logger } = await call();
      expect(answer.outcome).toEqual({
        kind: 'rejected', reason: 'invalid-input', issues: [], message: 'The input schema of Connector tool stripe-refund-payment threw: no such unit',
      });
      expect(logger.entries()).toContainEqual(expect.objectContaining({ message: 'Task invocation rejected', fields: expect.objectContaining({ reason: 'invalid-input' }) }));
      // A warm Lambda knows the secrets of the call before.
      parse = parseInput;
      respond = () => ({ refundId: 're_1' });
      const warm = await call({}, ENVIRONMENT, undefined, () => {
        respond = handler;
        parse = () => { throw new Error(`no unit ${SECRET}`); };
      });
      expect(warm.answer.outcome).toMatchObject({ kind: 'rejected', reason: 'invalid-input' });
      expect(JSON.stringify(warm.answer)).not.toContain('live');
      expect(written(warm.logger)).not.toContain('live');
    } finally {
      parse = parseInput;
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('answers misconfigured when reading the environment throws, because the handler did not run', async () => {
    const { answer } = await call({}, ENVIRONMENT, async () => { throw new Error('the parameter store is down'); });
    expect(answer.outcome).toEqual({ kind: 'misconfigured', reason: 'invalid-environment', message: expect.stringContaining('the parameter store is down') });
  });

  it('rejects a call for another task than its own', async () => {
    const handler = vi.fn();
    respond = handler;
    const { answer } = await call({ task: 'stripe-list-prices' });
    expect(answer.outcome).toEqual({
      kind: 'rejected', reason: 'malformed-payload', issues: [],
      message: 'The connector call is for the task "stripe-list-prices", and this Lambda runs "stripe-refund-payment".',
    });
    expect(handler).not.toHaveBeenCalled();
  });

  it.each(['null', '"pi_1"'])('looks for limited parameters in arguments that are no object: %s', async (text) => {
    respond = () => ({ refundId: 're_1' });
    parse = () => ({ success: true, data: null });
    try {
      expect((await call({ arguments: text, limitedParameters: ['paymentId'] })).answer.outcome.kind).toBe('succeeded');
      expect((await call({ limitedParameters: ['paymentId'] })).answer.outcome).toMatchObject({ kind: 'rejected', reason: 'changed-value' });
    } finally {
      parse = parseInput;
    }
  });

  it('rejects a parameter with a limit that the schema changed, and skips one the arguments leave out', async () => {
    const handler = vi.fn(() => ({ refundId: 're_1' }));
    respond = handler;
    const changed = await call({ arguments: '{"paymentId":" pi_1 "}', limitedParameters: ['amount', 'paymentId'] });
    expect(changed.answer.outcome).toEqual({
      kind: 'rejected', reason: 'changed-value', issues: [],
      message: 'The inputSchema of stripe.refundPayment changed the parameter "paymentId", which has a limit.',
    });
    expect(handler).not.toHaveBeenCalled();
    expect((await call({ limitedParameters: ['paymentId', 'amount', 'other'] })).answer.outcome.kind).toBe('succeeded');
  });

  it('rejects such a parameter also when the schema changed the arguments in place', async () => {
    const handler = vi.fn(() => ({ refundId: 're_1' }));
    respond = handler;
    parse = (input) => ({ success: true, data: Object.assign(input as object, { amount: 900 }) });
    try {
      expect((await call({ limitedParameters: ['amount'] })).answer.outcome).toMatchObject({ kind: 'rejected', reason: 'changed-value' });
    } finally {
      parse = parseInput;
    }
    expect(handler).not.toHaveBeenCalled();
  });

  it('answers misconfigured when a required entry has no value', async () => {
    const { answer } = await call({}, {});
    expect(answer.outcome).toMatchObject({ kind: 'misconfigured', reason: 'invalid-environment' });
  });

  it.each([
    ['another version', { apiVersion: '2020-01-01' }],
    ['no call key', { callKey: '' }],
    ['no run', { run: undefined }],
    ['no list of limited parameters', { limitedParameters: undefined }],
    ['arguments that are not JSON', { arguments: '{' }],
  ])('answers a payload with %s as malformed', async (_case, change) => {
    const { answer } = await call(change);
    expect(answer).toMatchObject({ apiVersion: CONNECTOR_CALL_API_VERSION, outcome: { kind: 'rejected', reason: 'malformed-payload', issues: [] } });
  });

  it('answers the message of a handler that threw, cut at 2,000 characters', async () => {
    respond = () => {
      throw new Error('x'.repeat(2_500));
    };
    const { answer, logger } = await call();
    expect(answer.outcome).toEqual({ kind: 'failed', reason: 'handler-threw', message: 'x'.repeat(2_000), durationMs: expect.any(Number) });
    expect(written(logger)).toContain('Task failed');
  });

  it('withholds an error that contains a secret, from the answer and from the log', async () => {
    respond = (connector) => {
      throw new Error(`401 for ${connector.secret()}`);
    };
    const { answer, logger } = await call();
    expect(answer.outcome).toMatchObject({ kind: 'failed', reason: 'handler-threw', message: 'The error message was withheld because it contained a secret.' });
    expect(logger.entries()).toContainEqual(expect.objectContaining({
      message: 'connector-tool.secret-in-output', fields: { tool: 'stripe.refundPayment', entry: 'STRIPE_SECRET_KEY' },
    }));
    expect(written(logger)).not.toContain('401 for');
  });

  it('fails a result with a secret that has a quote in it, and names the secret alone', async () => {
    respond = (connector) => ({ refundId: `re ${connector.secret()}` });
    const { answer, logger } = await call();
    expect(answer.outcome).toMatchObject({ kind: 'failed', reason: 'secret-in-output' });
    expect(JSON.stringify(answer)).not.toContain('live');
    expect(written(logger)).not.toContain('live');
    expect(written(logger)).toContain('STRIPE_SECRET_KEY');
  });

  it('fails a result its schema refuses with a fixed message, and logs the paths alone', async () => {
    respond = () => ({ refundId: 4711 });
    const { answer, logger } = await call();
    expect(answer.outcome).toEqual({
      kind: 'failed', reason: 'invalid-output', durationMs: expect.any(Number),
      message: 'The result does not match the outputSchema of stripe.refundPayment.',
    });
    expect(logger.entries()).toContainEqual(expect.objectContaining({
      message: 'connector-tool.invalid-output', fields: { tool: 'stripe.refundPayment', paths: ['refundId'] },
    }));
    expect(written(logger)).not.toContain('4711');
  });

  it('accepts a result of 1,048,576 bytes and fails one more, counted in UTF-8', async () => {
    const frame = '{"refundId":""}'.length;
    // Two bytes each, so that characters alone would pass the second one.
    const ofBytes = (bytes: number): string => 'é'.repeat(Math.floor((bytes - frame) / 2)) + 'a'.repeat((bytes - frame) % 2);
    respond = () => ({ refundId: ofBytes(1_048_576) });
    expect((await call()).answer.outcome.kind).toBe('succeeded');
    respond = () => ({ refundId: ofBytes(1_048_577) });
    expect((await call()).answer.outcome).toMatchObject({ kind: 'failed', reason: 'output-too-large' });
  });
});

describe('invokeConnectorTool', () => {
  const params = { input: { paymentId: 'pi_1' }, environment: ENVIRONMENT, run: RUN };

  it('runs a tool with the environment and the run given, and answers its result parsed', async () => {
    respond = (connector) => ({ refundId: `${connector.callKey()}-${connector.secret().length}` });
    expect(await invokeConnectorTool(Stripe, 'refundPayment', params))
      .toEqual({ kind: 'succeeded', output: { refundId: `key-1-${SECRET.length}` }, durationMs: expect.any(Number) });
  });

  it('answers the other outcomes as the Lambda does', async () => {
    respond = () => ({});
    expect(await invokeConnectorTool(Stripe, 'refundPayment', params)).toMatchObject({ kind: 'failed', reason: 'invalid-output' });
    expect(await invokeConnectorTool(Stripe, 'refundPayment', { ...params, input: {} })).toMatchObject({ kind: 'rejected', reason: 'invalid-input' });
    expect(await invokeConnectorTool(Stripe, 'refundPayment', { ...params, environment: {} })).toMatchObject({ kind: 'misconfigured', reason: 'invalid-environment' });
  });

  it('hands the lines to the logger given, and refuses a tool the connector does not have', async () => {
    respond = () => ({});
    const logger = new RecordingTaskLogger();
    await invokeConnectorTool(Stripe, 'refundPayment', { ...params, logger });
    expect(written(logger)).toContain('connector-tool.invalid-output');
    await expect(invokeConnectorTool(Stripe, 'chargeCard' as never, params)).rejects.toThrow('The connector "stripe" has no tool "chargeCard".');
  });
});
