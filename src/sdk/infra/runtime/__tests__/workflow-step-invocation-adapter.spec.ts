import { createHash } from 'node:crypto';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { StepOutputUploadV1 } from '@/sdk/contracts/workflow-step/v1/step-invocation-v1';
import type { StepResultV1 } from '@/sdk/contracts/workflow-step/v1/step-result-v1';
import { WaldeTask } from '@/sdk/domain/entities/task';
import type { WorkflowStepTriggerSource } from '@/sdk/domain/entities/task-invocation';
import type { TaskExecutionOutcome } from '@/sdk/domain/entities/task-outcome';
import type { HandlerRun } from '@/sdk/domain/ports/in/invocation-adapter';
import type { TaskHostContext } from '@/sdk/domain/ports/in/task-host-context';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import { DefaultInvocationAdapterRegistryFactory } from '../default-invocation-adapter-registry';
import { nodeTaskContextProvider } from '../node-task-context-provider';
import { stepTimeoutFrom, type StepTimeout } from '@/sdk/domain/entities/step-timeout';
import { RecordingDeadLetterForwarder, RecordingTaskLogger } from '../task-testing';
import { WorkflowStepInvocationAdapter } from '../workflow-step-invocation-adapter';
import { eventRecord, scheduleRecord } from './queued-fixtures';
import { LAMBDA_HOST, RecordingStepPayloads, STEP_EVENT_ID, stepInvocation } from './workflow-step-fixtures';

const HANDLER_RUN = { startedAt: '2026-12-24T10:00:01.000Z', endedAt: '2026-12-24T10:00:02.500Z' };
/** A handler that ended before its signal fired. */
const ENDED: HandlerRun = { ...HANDLER_RUN, timedOut: false, casePosts: { posts: [], droppedPosts: [] } };
const error = new Error('boom');
const sha256Of = (text: string): string => createHash('sha256').update(text).digest('hex');
/** An output whose JSON has exactly `bytes` bytes. */
const outputOf = (bytes: number): string => 'x'.repeat(bytes - 2);

interface CompleteInput {
  readonly outcome: TaskExecutionOutcome<unknown>;
  readonly payloads?: RecordingStepPayloads;
  readonly host?: TaskHostContext;
  readonly logger?: RecordingTaskLogger;
  readonly handlerRun?: HandlerRun;
  readonly timeout?: StepTimeout;
}

async function complete({ outcome, payloads, timeout, ...rest }: CompleteInput): Promise<StepResultV1> {
  const adapter = new WorkflowStepInvocationAdapter(payloads ?? new RecordingStepPayloads());
  const decoded = await adapter.decode(stepInvocation());
  if (!decoded.ok) {
    throw new Error('The fixture did not decode');
  }
  return await adapter.complete({
    outcome, event: decoded.invocation.event, completionMeta: { ...decoded.completionMeta, timeout }, host: LAMBDA_HOST, handlerRun: ENDED, ...rest,
  });
}

const succeeded = (output: unknown): TaskExecutionOutcome<unknown> => ({ kind: 'succeeded', output, durationMs: 1_500 });

describe('WorkflowStepInvocationAdapter.canHandle', () => {
  it('knows a step by the marker, and is the one adapter of the registry that does', () => {
    const registry = new DefaultInvocationAdapterRegistryFactory().create({ deadLetterForwarder: new RecordingDeadLetterForwarder() });
    expect(registry.find(stepInvocation())).toBeInstanceOf(WorkflowStepInvocationAdapter);
    expect(registry.all().at(-1)).toBeInstanceOf(WorkflowStepInvocationAdapter);
  });

  it('leaves every other event alone, a request whose body looks like a step included', () => {
    const adapter = new WorkflowStepInvocationAdapter(new RecordingStepPayloads());
    const request = { routeKey: 'POST /a', body: JSON.stringify(stepInvocation()), requestContext: { http: { method: 'POST', path: '/a' } } };
    for (const other of [null, 'workflow-step', request, scheduleRecord(), eventRecord(), { ...stepInvocation(), waldeInvocation: 'trigger' }]) {
      expect(adapter.canHandle(other)).toBe(false);
    }
  });
});

describe('WorkflowStepInvocationAdapter.decode', () => {
  it('builds the source of the step, without its input or a URL, because the runtime logs it', async () => {
    const invocation = stepInvocation();
    const decoded = await new WorkflowStepInvocationAdapter(new RecordingStepPayloads()).decode(invocation);
    expect(decoded).toMatchObject({ ok: true, taskName: 'create-order', invocation: { input: { item: 'pizza' } } });
    expect(decoded.ok && decoded.invocation.event).toEqual({
      id: STEP_EVENT_ID,
      occurredAt: '2026-12-24T10:00:00.000Z',
      source: {
        kind: 'workflow-step',
        executionId: '01JFSW3M8Q4T0V6X2Y9ZABCDEF',
        workflow: 'handle-order',
        version: '7',
        step: 'createOrder',
        iteration: 0,
        attempt: 2,
        deadline: invocation.deadline,
        caseId: 'case-1',
        caseReference: 42,
      },
    });
  });

  describe('and the time that the handler has', () => {
    const NOW = Date.parse('2026-12-24T10:00:00.000Z');
    beforeEach(() => {
      vi.useFakeTimers({ now: NOW });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    const decode = async ({ timeoutSeconds, deadlineMs, host }: { readonly timeoutSeconds?: number | null; readonly deadlineMs: number; readonly host?: TaskHostContext }) => {
      const invocation = stepInvocation({ deadline: new Date(NOW + deadlineMs).toISOString(), timeoutSeconds });
      const decoded = await new WorkflowStepInvocationAdapter(new RecordingStepPayloads()).decode(invocation, host);
      if (!decoded.ok) {
        throw new Error('The fixture did not decode');
      }
      return { endsInMs: Date.parse(decoded.invocation.event.source.deadline) - NOW, stepTimeout: decoded.stepTimeout, meta: decoded.completionMeta.timeout };
    };

    it.each([
      ['the timeout of the step', { timeoutSeconds: 20, deadlineMs: 60_000, host: LAMBDA_HOST }, 20_000],
      ['the time at which Lambda stops the function', { timeoutSeconds: 40, deadlineMs: 60_000, host: LAMBDA_HOST }, 30_000],
      ['the time at which Lambda stops a step without a timeout', { timeoutSeconds: null, deadlineMs: 60_000, host: LAMBDA_HOST }, 30_000],
      ['the deadline of the engine', { timeoutSeconds: 20, deadlineMs: 10_000, host: LAMBDA_HOST }, 10_000],
      ['the deadline of the engine without anything else', { timeoutSeconds: null, deadlineMs: 60_000 }, 60_000],
    ])('names %s when that comes first', async (_name, input, endsInMs) => {
      expect(await decode(input)).toMatchObject({ endsInMs });
    });

    it('gives the runtime and the result the timeout, counted from the arrival', async () => {
      const timeout = { seconds: 20, endsAt: NOW + 20_000 };
      expect(await decode({ timeoutSeconds: 20, deadlineMs: 60_000 })).toMatchObject({ stepTimeout: timeout, meta: timeout });
    });

    it.each([null, undefined])('has no timeout when the message says %s, as that of an older engine does', async (timeoutSeconds) => {
      expect(await decode({ timeoutSeconds, deadlineMs: 60_000 })).toEqual({ endsInMs: 60_000, stepTimeout: undefined, meta: undefined });
    });
  });

  it('fetches an input that is stored', async () => {
    const payloads = new RecordingStepPayloads({ stored: '{"item":"calzone"}' });
    const place = { url: 'https://storage.example/input', sha256: 'a'.repeat(64), bytes: 18 };
    const input = { kind: 'stored', ...place } as const;
    const decoded = await new WorkflowStepInvocationAdapter(payloads).decode(stepInvocation({ input }));
    expect(decoded).toMatchObject({ ok: true, invocation: { input: { item: 'calzone' } } });
    expect(payloads.downloads).toEqual([{ ...place, until: Infinity }]);
  });

  it('gives a transfer the time that Lambda leaves, less a quarter of a second for the answer', async () => {
    vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00.000Z') });
    try {
      const payloads = new RecordingStepPayloads();
      const input = { kind: 'stored', url: 'https://storage.example/input', sha256: 'a'.repeat(64), bytes: 2 } as const;
      const host = { ...LAMBDA_HOST, getRemainingTimeInMillis: () => 3_000 };
      await new WorkflowStepInvocationAdapter(payloads).decode(stepInvocation({ input }), host);
      await complete({ outcome: succeeded(outputOf(70_000)), payloads, host });
      expect([payloads.downloads[0].until, payloads.uploads[0].until]).toEqual([Date.now() + 2_750, Date.now() + 2_750]);

      // A container can answer after its limit, when nothing is left.
      const container = { ...LAMBDA_HOST, getRemainingTimeInMillis: () => 0, stopSignal: new AbortController().signal };
      await complete({ outcome: succeeded(outputOf(70_000)), payloads, host: container });
      expect(payloads.uploads[1].until).toBe(Infinity);
    } finally {
      vi.useRealTimers();
    }
  });

  it('does not start the task when its input cannot be read', async () => {
    const payloads = new RecordingStepPayloads({ failure: 'the storage answered 403' });
    const input = { kind: 'stored', url: 'https://storage.example/input', sha256: 'a'.repeat(64), bytes: 18 } as const;
    expect(await new WorkflowStepInvocationAdapter(payloads).decode(stepInvocation({ input }))).toMatchObject({
      ok: false,
      event: { id: STEP_EVENT_ID },
      rejection: { reason: 'not-started', message: 'The task could not be started: the step\'s input could not be read, because the storage answered 403.' },
    });
  });
});

describe('WorkflowStepInvocationAdapter.complete', () => {
  it('answers the output of a success with where and when it ran', async () => {
    expect(await complete({ outcome: succeeded({ orderId: 'o-1' }) })).toEqual({
      apiVersion: '2026-12-23',
      attemptId: `${STEP_EVENT_ID}.2`,
      outcome: 'succeeded',
      output: { kind: 'inline', value: { orderId: 'o-1' } },
      error: null,
      posts: [],
      droppedPosts: [],
      ...HANDLER_RUN,
      runtime: { kind: 'lambda', name: 'site-1-create-order-v3' },
      logs: { group: '/walde/site-1', stream: 'stream-1', requestId: 'req-1' },
    });
  });

  const issues = [{ path: ['order', 'total'], message: 'Required' }, { path: [], message: 'Expected object' }];
  it.each<[string, TaskExecutionOutcome<unknown>, { code: string; message: string }]>([
    ['a handler that threw', { kind: 'failed', error, message: 'boom', durationMs: 1 }, { code: 'handler-error', message: 'boom' }],
    ['a handler that refused', { kind: 'forbidden', message: 'Forbidden: not yours' }, { code: 'handler-error', message: 'Forbidden: not yours' }],
    ['an output the schema refused', { kind: 'failed', reason: 'invalid-output', error, message: 'The step returned an output that outputSchema refuses: orderId (Required).', durationMs: 1 },
      { code: 'invalid-output', message: 'The step returned an output that outputSchema refuses: orderId (Required).' }],
    ['an input the schema refused', { kind: 'rejected', reason: 'invalid-input', message: 'Invalid input: …', issues },
      { code: 'invalid-input', message: 'The task refused the step\'s input: order.total (Required); input (Expected object).' }],
    ['a task that did not start', { kind: 'rejected', reason: 'not-started', message: 'The task could not be started: its deadline had passed.', issues: [] },
      { code: 'task-not-started', message: 'The task could not be started: its deadline had passed.' }],
    ['a wrong configuration', { kind: 'misconfigured', reason: 'invalid-environment', message: 'STRIPE_KEY is missing', error }, { code: 'misconfigured', message: 'STRIPE_KEY is missing' }],
    ['a caller nobody admitted', { kind: 'unauthenticated', message: 'no session' }, { code: 'misconfigured', message: 'no session' }],
  ])('answers %s as a failed attempt', async (_name, outcome, expected) => {
    expect(await complete({ outcome })).toMatchObject({ outcome: 'failed', output: null, error: expected, posts: [] });
  });

  it('answers a failure after the time was over as a timeout, with the text of the error', async () => {
    const late = { handlerRun: { ...ENDED, timedOut: true } };
    const failed = { kind: 'failed', error, message: 'The run reached its time limit', durationMs: 1 } as const;
    expect(await complete({ outcome: failed, ...late })).toMatchObject({ outcome: 'failed', error: { code: 'task-timeout', message: 'The run reached its time limit' }, ...HANDLER_RUN });
    expect(await complete({ outcome: { ...failed, reason: 'invalid-output', message: 'cut short' }, ...late })).toMatchObject({ error: { code: 'task-timeout', message: 'cut short' } });
    // What the handler refused itself, and an output it did return, are no matter of time.
    expect(await complete({ outcome: { kind: 'forbidden', message: 'Forbidden: not yours' }, ...late })).toMatchObject({ error: { code: 'handler-error' } });
    expect(await complete({ outcome: succeeded(outputOf(1_048_577)), ...late })).toMatchObject({ error: { code: 'output-too-large' } });
    expect(await complete({ outcome: succeeded({ done: true }), ...late })).toMatchObject({ outcome: 'succeeded' });
  });

  it('answers a failure after the timeout of the step with a text that names it', async () => {
    const receivedAt = Date.parse(HANDLER_RUN.startedAt);
    const failed = { kind: 'failed', error, message: 'The run reached its time limit', durationMs: 1 } as const;
    const late = { handlerRun: { ...ENDED, timedOut: true }, timeout: stepTimeoutFrom({ seconds: 1, receivedAt }) };
    const stepTimeout = { code: 'step-timeout', message: 'The step did not finish within its timeout of 1 seconds.' };
    expect(await complete({ outcome: failed, ...late })).toMatchObject({ outcome: 'failed', error: stepTimeout, ...HANDLER_RUN });
    expect(await complete({ outcome: { ...failed, reason: 'invalid-output', message: 'cut short' }, ...late })).toMatchObject({ error: stepTimeout });
    expect(await complete({ outcome: { kind: 'forbidden', message: 'Forbidden: not yours' }, ...late })).toMatchObject({ error: { code: 'handler-error' } });
    expect(await complete({ outcome: succeeded({ done: true }), ...late })).toMatchObject({ outcome: 'succeeded' });

    // The handler ended after 1.5 seconds: Lambda's limit came before a timeout of two.
    const longer = stepTimeoutFrom({ seconds: 2, receivedAt });
    expect(await complete({ outcome: failed, ...late, timeout: longer })).toMatchObject({ error: { code: 'task-timeout', message: failed.message } });
    expect(await complete({ outcome: failed, timeout: longer })).toMatchObject({ error: { code: 'handler-error' } });
  });

  it('says that the handler never began when it did not', async () => {
    const result = await complete({ outcome: { kind: 'rejected', reason: 'invalid-input', message: 'no', issues }, handlerRun: undefined });
    expect(result.startedAt).toBeNull();
    expect(new Date(result.endedAt).toISOString()).toBe(result.endedAt);
  });

  it('cuts a long message to 2,000 characters and never inside a character', async () => {
    const messageOf = async (message: string): Promise<string> => (await complete({ outcome: { kind: 'failed', error, message, durationMs: 1 } })).error!.message;
    expect(await messageOf('a'.repeat(2_000))).toHaveLength(2_000);
    expect(await messageOf('a'.repeat(3_000))).toBe('a'.repeat(2_000));
    expect(await messageOf(`${'a'.repeat(1_999)}\u{1F355}tail`)).toBe('a'.repeat(1_999));
  });

  it('refuses an output that JSON cannot hold', async () => {
    const circular: Record<string, unknown> = {};
    circular.self = circular;
    for (const output of [undefined, 10n, circular]) {
      expect(await complete({ outcome: succeeded(output) })).toMatchObject({
        outcome: 'failed',
        error: { code: 'invalid-output', message: 'The step returned an output that outputSchema refuses: output (cannot be written as JSON).' },
      });
    }
  });

  it('refuses a number that is not finite and an output that is nested too deep', async () => {
    const refused = async (output: unknown): Promise<unknown> => (await complete({ outcome: succeeded(output) })).error;
    const deep = Array.from({ length: 201 }).reduce<unknown>((inner) => [inner], 1);
    expect(await refused({ total: NaN })).toEqual({ code: 'invalid-output', message: 'The step returned an output that outputSchema refuses: total (must be a finite number).' });
    expect(await refused(deep)).toEqual({ code: 'invalid-output', message: 'The step returned an output that outputSchema refuses: output (is nested more than 200 levels deep).' });
  });

  it('names the container as the runtime when the host has a stop signal', async () => {
    const host = { ...LAMBDA_HOST, functionName: 'unit-1', logGroupName: null, stopSignal: new AbortController().signal };
    expect(await complete({ outcome: succeeded({}), host })).toMatchObject({
      runtime: { kind: 'container', name: 'unit-1' }, logs: { group: 'unknown', stream: 'stream-1', requestId: 'req-1' },
    });
  });
});

describe('WorkflowStepInvocationAdapter and a large output', () => {
  it('keeps 65,536 bytes in the result and uploads one more', async () => {
    const payloads = new RecordingStepPayloads();
    expect((await complete({ outcome: succeeded(outputOf(65_536)), payloads })).output).toEqual({ kind: 'inline', value: outputOf(65_536) });
    expect(payloads.uploads).toEqual([]);

    const body = JSON.stringify(outputOf(65_537));
    expect((await complete({ outcome: succeeded(outputOf(65_537)), payloads })).output).toEqual({ kind: 'stored', sha256: sha256Of(body), bytes: 65_537 });
    expect(payloads.uploads).toEqual([{ form: stepInvocation().outputUpload, sha256: sha256Of(body), body, until: expect.any(Number) }]);
  });

  it('counts bytes and not characters', async () => {
    const payloads = new RecordingStepPayloads();
    const text = 'è'.repeat(40_000);
    expect((await complete({ outcome: succeeded(text), payloads })).output).toMatchObject({ kind: 'stored', bytes: 80_002 });
  });

  it('asks the host for a fresh form when it offers one, and only for an output it uploads', async () => {
    const payloads = new RecordingStepPayloads();
    const fresh: StepOutputUploadV1 = { url: 'https://storage.example/fresh', fields: { policy: 'new' }, keyPrefix: 'attempt-2/upload-', expiresAt: '2026-12-25T10:00:00.000Z' };
    const fetchOutputForm = vi.fn(async () => fresh);
    const host = { ...LAMBDA_HOST, stopSignal: new AbortController().signal, fetchOutputForm };

    await complete({ outcome: succeeded({ small: true }), payloads, host });
    expect(fetchOutputForm).not.toHaveBeenCalled();
    await complete({ outcome: succeeded(outputOf(70_000)), payloads, host });
    expect(payloads.uploads.map(({ form }) => form)).toEqual([fresh]);
  });

  it('answers output-lost when the upload or the fresh form fails, and logs why without a URL', async () => {
    const lost = { outcome: 'failed', output: null, error: { code: 'output-lost', message: 'The step finished, but its output could not be stored.' } };
    const logger = new RecordingTaskLogger();
    const payloads = new RecordingStepPayloads({ failure: 'the storage answered 403' });
    expect(await complete({ outcome: succeeded(outputOf(70_000)), payloads, logger })).toMatchObject({ ...lost, ...HANDLER_RUN });
    expect(logger.entries('ERROR')).toEqual([
      { severity: 'ERROR', message: 'Task output lost', fields: { errorId: STEP_EVENT_ID, errorMessage: 'the storage answered 403', outputBytes: 70_000 } },
    ]);

    const host = { ...LAMBDA_HOST, fetchOutputForm: async (): Promise<StepOutputUploadV1> => { throw new Error('the platform did not answer'); } };
    expect(await complete({ outcome: succeeded(outputOf(70_000)), host })).toMatchObject(lost);
  });

  it('accepts 1,048,576 bytes and answers output-too-large for one more, without an upload', async () => {
    const payloads = new RecordingStepPayloads();
    expect((await complete({ outcome: succeeded(outputOf(1_048_576)), payloads })).output).toMatchObject({ kind: 'stored', bytes: 1_048_576 });
    expect(await complete({ outcome: succeeded(outputOf(1_048_577)), payloads })).toMatchObject({
      outcome: 'failed',
      error: { code: 'output-too-large', message: 'The step returned 1048577 bytes, exceeding the limit of 1048576.' },
    });
    expect(payloads.uploads).toHaveLength(1);
  });
});

describe('WorkflowStepInvocationAdapter and the case', () => {
  const comment = (chars: number, character = 'x') => ({ kind: 'comment', commentKind: 'note', text: character.repeat(chars) }) as const;
  const dropped = { kind: 'title', code: 'case/invalid-title', message: 'No title.' } as const;
  const posted = (posts: HandlerRun['casePosts']['posts'], droppedPosts: HandlerRun['casePosts']['droppedPosts'] = []) => ({ handlerRun: { ...ENDED, casePosts: { posts, droppedPosts } } });
  const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');

  it('decodes the access to the files beside the event, which has no word of it', async () => {
    const caseFiles = { url: 'https://api.walde.ai/v1/workflow-steps/case-files', token: 'a.eyJb.c' };
    const decoded = await new WorkflowStepInvocationAdapter(new RecordingStepPayloads()).decode(stepInvocation({ caseFiles }));
    expect(decoded).toMatchObject({ ok: true, caseFiles });
    expect(JSON.stringify(decoded.ok && decoded.invocation)).not.toContain('case-files');
    expect(await new WorkflowStepInvocationAdapter(new RecordingStepPayloads()).decode(stepInvocation())).toMatchObject({ ok: true, caseFiles: undefined });
  });

  it('sends the posts with every result of a handler that ran', async () => {
    const posts = { posts: [comment(3)], droppedPosts: [dropped] };
    const run = posted(posts.posts, posts.droppedPosts);
    const lost = new RecordingStepPayloads({ failure: 'the storage answered 403' });
    expect(await complete({ outcome: succeeded({}), ...run })).toMatchObject({ outcome: 'succeeded', ...posts });
    expect(await complete({ outcome: { kind: 'failed', error, message: 'boom', durationMs: 1 }, ...run })).toMatchObject({ outcome: 'failed', ...posts });
    expect(await complete({ outcome: succeeded(outputOf(70_000)), payloads: lost, ...run })).toMatchObject({ error: { code: 'output-lost' }, ...posts });
  });

  it.each([
    ['posts', [comment(500), comment(500, '\u{1F355}')], []],
    ['dropped posts', [], [dropped, dropped]],
    ['both', [comment(500)], [dropped]],
  ] as const)('uploads an output that has no room in the message beside the %s', async (_name, posts, droppedPosts) => {
    const run = posted(posts, droppedPosts);
    const room = 65_536 - (posts.length === 0 ? 0 : bytesOf(posts)) - (droppedPosts.length === 0 ? 0 : bytesOf(droppedPosts));
    const payloads = new RecordingStepPayloads();
    expect((await complete({ outcome: succeeded(outputOf(room)), payloads, ...run })).output).toMatchObject({ kind: 'inline' });
    expect((await complete({ outcome: succeeded(outputOf(room + 1)), payloads, ...run })).output).toMatchObject({ kind: 'stored', bytes: room + 1 });
    expect(payloads.uploads).toHaveLength(1);
  });
});

describe('a task of a Lambda as a step', () => {
  class CreateOrder extends WaldeTask<{ item: string }, { orderId: string; item: string }, WorkflowStepTriggerSource> {
    readonly inputSchema = z.object({ item: z.string() });
    readonly outputSchema = z.object({ orderId: z.string(), item: z.string() });

    async handler({ item }: { item: string }): Promise<{ orderId: string; item: string }> {
      if (item === 'pineapple') {
        throw new Error('No pineapple here');
      }
      return { orderId: this.context.event.id, item };
    }
  }

  const lines: Record<string, unknown>[] = [];
  beforeEach(() => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); });
  });
  afterEach(() => vi.restoreAllMocks());

  const run = async (task: string, item: string): Promise<StepResultV1> =>
    (await createTaskHandler(new CreateOrder(), { taskName: 'create-order', defaultTaskKind: 'task', userPools: [] })
      .handle(stepInvocation({ task: { name: task, version: 3 }, input: { kind: 'inline', value: { item } } }), LAMBDA_HOST)) as StepResultV1;

  it('answers a result for a success, a handler error and another task\'s name, and logs one execution', async () => {
    const result = await run('create-order', 'pizza');
    expect(result).toMatchObject({ outcome: 'succeeded', output: { kind: 'inline', value: { orderId: STEP_EVENT_ID, item: 'pizza' } }, runtime: { kind: 'lambda' } });
    expect(Date.parse(result.endedAt)).toBeGreaterThanOrEqual(Date.parse(result.startedAt!));
    expect(lines.map(({ message, executionId, triggerKind }) => [message, executionId, triggerKind])).toEqual([
      ['Task invoked', STEP_EVENT_ID, 'workflow-step'], ['Task succeeded', STEP_EVENT_ID, 'workflow-step'],
    ]);

    const failed = await run('create-order', 'pineapple');
    expect(failed).toMatchObject({ outcome: 'failed', error: { code: 'handler-error', message: 'No pineapple here' } });
    expect(failed.startedAt).not.toBeNull();
    expect(await run('ship-order', 'pizza')).toMatchObject({ outcome: 'failed', startedAt: null, error: { code: 'misconfigured' } });
  });

  /** Runs one attempt of a task with this handler, which nobody type-checked. */
  const attempt = async (handler: () => Promise<unknown>, host: TaskHostContext = LAMBDA_HOST): Promise<StepResultV1> => {
    const task = { taskKind: 'task', triggers: [], inputSchema: z.unknown(), outputSchema: z.object({ done: z.boolean() }), handler };
    return (await createTaskHandler(task as never, { taskName: 'create-order', defaultTaskKind: 'task', userPools: [] }).handle(stepInvocation(), host)) as StepResultV1;
  };

  const throwing = Object.defineProperty(new Error('replaced'), 'message', { get: () => { throw new Error('no message for you'); } });
  const messages = [{ status: 400 }, 404, ['a'], undefined].map((message) => Object.assign(new Error('replaced'), { message }));
  const forbidden = Object.assign(new Error('replaced'), { name: 'WaldeForbiddenError', message: { only: 'admins' } });
  it.each<[string, unknown, string]>([
    ['an object as its message', messages[0], '{"status":400}'],
    ['a number as its message', messages[1], '404'],
    ['a list as its message', messages[2], '["a"]'],
    ['no message', messages[3], ''],
    ['a message that throws', throwing, 'the task threw a value that has no text'],
    ['no prototype', Object.create(null), 'the task threw a value that has no text'],
    ['a refusal with an object as its message', forbidden, 'Forbidden: {"only":"admins"}'],
  ])('answers an error with %s as a handler error with a text', async (_name, thrown, message) => {
    expect((await attempt(async () => { throw thrown; })).error).toEqual({ code: 'handler-error', message });
  });

  it('answers a timeout for a handler that obeys its signal, and its own error for one that failed before', async () => {
    const host = { ...LAMBDA_HOST, getRemainingTimeInMillis: () => 60 };
    const obeying = async (): Promise<unknown> => {
      const { signal } = nodeTaskContextProvider.current()!;
      return await new Promise((_resolve, reject) => { signal.addEventListener('abort', () => reject(signal.reason as Error)); });
    };
    const result = await attempt(obeying, host);
    expect(result).toMatchObject({ outcome: 'failed', startedAt: expect.any(String), error: { code: 'task-timeout', message: 'The run reached its time limit' } });
    expect(lines.at(-1)).toMatchObject({ message: 'Task failed', errorName: 'TimeoutError' });
    expect((await attempt(async () => { throw new DOMException('a slow shop', 'TimeoutError'); }, host)).error).toEqual({ code: 'handler-error', message: 'a slow shop' });
  });
});
