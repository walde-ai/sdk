import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { TRIGGER_BRAND, TRIGGER_PAYLOAD } from '@/sdk/domain/entities/task-trigger';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { WaldeTool } from '@/sdk/domain/entities/tool';
import type { WaldeRunPerson } from '@/sdk/domain/entities/tool-context';
import { MAX_TOOL_ANSWER_CHARACTERS, modelTextOf, toolOutcomeDocumentOf } from '@/sdk/domain/entities/tool-outcome';
import { WaldeConfigurationError, WaldeToolError } from '@/sdk/domain/errors';
import { none, some } from '@/std';

import { RecordingTaskLogger, createTaskContext, invokeTask, simulateSchedule } from '../task-testing';
import { createToolRun, invokeTool } from '../tool-testing';

const ANNA: WaldeRunPerson = { email: 'anna@example.com', name: 'Anna Rossi', language: 'it' };
const LUCA: WaldeRunPerson = { email: 'luca@example.com', name: 'Luca Bianchi', language: '' };

interface OrderInput {
  orderId: string;
}

class GetOrder extends WaldeTool<OrderInput, unknown> {
  readonly description = 'Returns one order.';
  readonly inputSchema = z.object({ orderId: z.string() });
  readonly outputSchema = z.object({ status: z.string(), source: z.string().default('store') });

  constructor(private readonly work: (input: OrderInput) => unknown) {
    super();
  }

  async handler(input: OrderInput): Promise<unknown> {
    return this.work(input);
  }
}

class WhoAsks extends WaldeTool<Record<string, never>, string> {
  readonly description = 'Names the person of the run.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();

  async handler(): Promise<string> {
    await new Promise((resolve) => setTimeout(resolve, 5));
    const { person, id } = this.context.run;
    return `${id}:${person.isSome() ? person.value.email : 'nobody'}`;
  }

  readOutside(): unknown {
    return this.context;
  }
}

const FIELDS = { tool: 'get_order', runId: 'test-run', callKey: 'test-call' };

describe('ToolRuntime', () => {
  it('answers the value the output schema parsed, which the model receives as JSON', async () => {
    const outcome = await invokeTool(new GetOrder(() => ({ status: 'shipped', secret: 1 })), { input: { orderId: '1042' } });
    expect(outcome).toEqual({ kind: 'succeeded', output: { status: 'shipped', source: 'store' }, durationMs: expect.any(Number) });
    expect(modelTextOf(outcome)).toBe('{"status":"shipped","source":"store"}');
  });

  it('never runs the handler on an input that does not match, and logs the paths alone', async () => {
    let ran = false;
    const logger = new RecordingTaskLogger();
    const outcome = await invokeTool(new GetOrder(() => { ran = true; return {}; }), { input: { orderId: 1042 }, logger });
    expect(ran).toBe(false);
    expect(outcome).toMatchObject({
      kind: 'invalid-input',
      issues: [{ path: ['orderId'], message: 'Invalid input: expected string, received number' }],
    });
    expect(modelTextOf(outcome)).toBe('Error: The input of get_order is not valid: orderId: Invalid input: expected string, received number.');
    expect(logger.entries()).toEqual([{ severity: 'WARN', message: 'tool.input.rejected', fields: { ...FIELDS, paths: ['orderId'] } }]);
  });

  it('ends the text of a refused input once, whether the schema ends its message or not', async () => {
    const refusing = (message: string): GetOrder => Object.assign(new GetOrder(() => ({})), {
      inputSchema: { safeParse: () => ({ success: false, error: { issues: [{ path: ['orderId'], message }] } }) },
    });
    for (const message of ['Give the number of the order', 'Give the number of the order.']) {
      expect(modelTextOf(await invokeTool(refusing(message), { input: {} }))).toBe('Error: The input of get_order is not valid: orderId: Give the number of the order.');
    }
  });

  it('keeps the issues of a wrong result out of the model text, and logs them', async () => {
    const logger = new RecordingTaskLogger();
    const outcome = await invokeTool(new GetOrder(() => ({ status: 7 })), { input: { orderId: '1' }, logger });
    expect(outcome.kind).toBe('invalid-output');
    expect(modelTextOf(outcome)).toBe('Error: get_order returned a result that does not match its output schema.');
    expect(logger.entries()).toEqual([{
      severity: 'ERROR',
      message: 'tool.output.rejected',
      fields: { ...FIELDS, issues: [{ path: ['status'], message: 'Invalid input: expected string, received number' }] },
    }]);
  });

  it('refuses a result JSON cannot carry', async () => {
    class Loops extends WaldeTool<unknown, unknown> {
      readonly description = 'Answers a value that contains itself.';
      readonly inputSchema = z.object({});
      readonly outputSchema = WaldeInput.unknown();
      async handler(): Promise<unknown> {
        const value: Record<string, unknown> = {};
        value.self = value;
        return value;
      }
    }
    expect((await invokeTool(new Loops(), { input: {} })).kind).toBe('invalid-output');
  });

  it('shows the model the message of a WaldeToolError', async () => {
    const outcome = await invokeTool(new GetOrder(() => { throw new WaldeToolError('There is no order 7.'); }), { input: { orderId: '7' } });
    expect(outcome).toMatchObject({ kind: 'failed', message: 'There is no order 7.', shownToModel: 'There is no order 7.' });
    expect(modelTextOf(outcome)).toBe('Error: There is no order 7.');
  });

  it('recognizes a WaldeToolError of another copy of the SDK by its name', async () => {
    const foreign = Object.assign(new Error('Sold out.'), { name: 'WaldeToolError' });
    const outcome = await invokeTool(new GetOrder(() => { throw foreign; }), { input: { orderId: '7' } });
    expect(modelTextOf(outcome)).toBe('Error: Sold out.');
  });

  it('hides any other error from the model, and logs its name, message and stack', async () => {
    const logger = new RecordingTaskLogger();
    const outcome = await invokeTool(new GetOrder(() => { throw new TypeError('role arn:aws:iam::1 denied'); }), { input: { orderId: 'secret-id' }, logger });
    expect(outcome).toMatchObject({ kind: 'failed', message: 'role arn:aws:iam::1 denied', shownToModel: 'get_order failed.' });
    expect(modelTextOf(outcome)).toBe('Error: get_order failed.');
    expect(toolOutcomeDocumentOf(outcome)).not.toHaveProperty('error');
    expect(logger.entries()).toEqual([{
      severity: 'ERROR',
      message: 'tool.handler.failed',
      fields: { ...FIELDS, errorName: 'TypeError', errorMessage: 'role arn:aws:iam::1 denied', errorStack: expect.stringContaining('TypeError') },
    }]);
    expect(JSON.stringify(logger.entries())).not.toContain('secret-id');
  });

  it('cuts the text of a long result inside the limit of the harness', async () => {
    const outcome = await invokeTool(new GetOrder(() => ({ status: 'x'.repeat(150_000) })), { input: { orderId: '1' } });
    const text = modelTextOf(outcome);
    expect(text).toHaveLength(MAX_TOOL_ANSWER_CHARACTERS);
    expect(text).toMatch(/\[Output truncated: the result has 1500\d\d characters\. Ask for less in the next call\.\]$/);
  });

  it('gives two concurrent runs their own person', async () => {
    const outcomes = await Promise.all([
      invokeTool(new WhoAsks(), { input: {}, run: createToolRun({ id: 'a', person: some(ANNA) }) }),
      invokeTool(new WhoAsks(), { input: {}, run: createToolRun({ id: 'b', person: some(LUCA) }) }),
      invokeTool(new WhoAsks(), { input: {}, run: createToolRun({ id: 'c', person: none() }) }),
    ]);
    expect(outcomes.map((outcome) => outcome.kind === 'succeeded' && outcome.output)).toEqual(['a:anna@example.com', 'b:luca@example.com', 'c:nobody']);
  });

  it('reads its own run inside the task that hosts it, and leaves the task its context', async () => {
    class Host extends WaldeTask<unknown, string> {
      readonly inputSchema = WaldeInput.unknown();
      readonly triggers = [{ [TRIGGER_BRAND]: true as const, kind: 'schedule' as const, id: 'nightly', [TRIGGER_PAYLOAD]: undefined }];
      async handler(): Promise<string> {
        const outcome = await invokeTool(new WhoAsks(), { input: {}, run: createToolRun({ person: some(ANNA) }) });
        return `${this.context.execution.taskName} ${outcome.kind === 'succeeded' ? outcome.output : outcome.kind}`;
      }
    }
    const { context } = simulateSchedule({ triggerId: 'nightly' });
    const source = context.event.source;
    const outcome = await invokeTask(new Host() as never, {
      context: createTaskContext({ taskName: 'host', taskKind: 'task', source }),
      input: undefined,
    });
    expect(outcome).toMatchObject({ kind: 'succeeded', output: 'host test-run:anna@example.com' });
  });

  it('refuses this.context outside a run', () => {
    expect(() => new WhoAsks().readOutside()).toThrow(WaldeConfigurationError);
    expect(() => new WhoAsks().readOutside()).toThrow(/Tool WhoAsks read this\.context outside of a run/);
  });

  it('gives a test the documented run', () => {
    expect(createToolRun()).toEqual({ id: 'test-run', agent: 'test', profile: 'test', callKey: 'test-call', person: none() });
  });
});
