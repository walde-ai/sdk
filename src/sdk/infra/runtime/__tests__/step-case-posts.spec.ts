import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { StepResultV1 } from '@/sdk/contracts/workflow-step/v1/step-result-v1';
import type { TaskCaseFile } from '@/sdk/domain/entities/task-case';
import type { TaskContext } from '@/sdk/domain/entities/task-context';
import type { IStepCaseFiles, StepCaseFileUpload, StepCaseFilesAccess } from '@/sdk/domain/ports/out/step-case-files';
import { createTaskHandler, type TaskHandlerDependencies } from '@/sdk/infra/lambda/walde-task-handler';

import { createTaskCaseFactory } from '../case/task-case-run';
import { LAMBDA_HOST, stepInvocation } from './workflow-step-fixtures';

const TOKEN = `${'aZ09'.repeat(9)}.eyJ${'bY18'.repeat(20)}.${'c_-7'.repeat(10)}`;
const CASE_FILES: StepCaseFilesAccess = { url: 'https://api.walde.ai/v1/workflow-steps/case-files', token: TOKEN };
const PDF = { name: 'invoice.pdf', contentType: 'application/pdf', body: 'one' };
const OPENED: TaskCaseFile = { id: 'file-0', name: 'order.pdf', contentType: 'application/pdf', sizeBytes: 3, body: new Uint8Array([1, 2, 3]) };

type Handler = (context: TaskContext<never>, input: { readonly order: number }) => Promise<unknown>;

/** A task whose handler is given what `this.context` holds. */
function taskOf(handler: Handler, members: object = {}): never {
  return {
    taskKind: 'task', triggers: [], inputSchema: z.object({ order: z.number() }), outputSchema: z.object({ done: z.boolean() }), ...members,
    handler: async (input: { readonly order: number }) => await handler((await import('../node-task-context-provider')).nodeTaskContextProvider.current() as never, input),
  } as never;
}

const note = (text: string): object => ({ kind: 'comment', commentKind: 'note', text });

describe('this.context.case', () => {
  let lines: Record<string, unknown>[];
  beforeEach(() => {
    lines = [];
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(JSON.parse(line) as Record<string, unknown>); });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  const warnings = (): unknown[] => lines.filter(({ severity }) => severity === 'WARN').map(({ message }) => message);

  const handlerOf = (task: never, dependencies: TaskHandlerDependencies<never> = {}) =>
    createTaskHandler(task, { taskName: 'create-order', defaultTaskKind: 'task', userPools: [], ...dependencies } as never);

  /** One attempt as the engine starts it. */
  const attempt = async (handler: Handler, overrides: Parameters<typeof stepInvocation>[0] = {}, dependencies: TaskHandlerDependencies<never> = {}): Promise<StepResultV1> =>
    (await handlerOf(taskOf(handler), dependencies).handle(stepInvocation({ input: { kind: 'inline', value: { order: 7 } }, ...overrides }), LAMBDA_HOST)) as StepResultV1;

  describe('of a step', () => {
    it('sends what the handler posted with its result, and what it dropped', async () => {
      const result = await attempt(async ({ case: taskCase }) => {
        taskCase.comment('Order 7 created');
        taskCase.setTitle('');
        taskCase.setTag('order', '7');
        return { done: true };
      });
      expect(result).toMatchObject({
        outcome: 'succeeded',
        posts: [note('Order 7 created'), { kind: 'tag', key: 'order', value: '7' }],
        droppedPosts: [{ kind: 'title', code: 'case/invalid-title' }],
      });
    });

    it.each<[string, Handler, string]>([
      ['throws', async ({ case: taskCase }) => { taskCase.comment('No stock'); throw new Error('boom'); }, 'handler-error'],
      ['returns what the schema refuses', async ({ case: taskCase }) => { taskCase.comment('No stock'); return { done: 'yes' }; }, 'invalid-output'],
    ])('sends them also when the handler %s', async (_name, handler, code) => {
      expect(await attempt(handler)).toMatchObject({ outcome: 'failed', error: { code }, posts: [note('No stock')], droppedPosts: [] });
    });

    it('sends none when the handler did not start', async () => {
      const handler = vi.fn<Handler>(async () => ({ done: true }));
      expect(await attempt(handler, { input: { kind: 'inline', value: {} } })).toMatchObject({ startedAt: null, posts: [], droppedPosts: [] });
      expect(handler).not.toHaveBeenCalled();
    });

    it('keeps the posts of two attempts apart that run at once in one process', async () => {
      let both: () => void = () => undefined;
      const bothPosted = new Promise<void>((resolve) => { both = resolve; });
      let posted = 0;
      const handler = handlerOf(taskOf(async ({ case: taskCase }, { order }) => {
        taskCase.comment(`first of ${order}`);
        posted += 1;
        if (posted === 2) {
          both();
        }
        await bothPosted;
        taskCase.comment(`second of ${order}`);
        return { done: true };
      }));
      const results = await Promise.all([1, 2].map(async (order) =>
        (await handler.handle(stepInvocation({ input: { kind: 'inline', value: { order } } }), LAMBDA_HOST)) as StepResultV1));
      expect(results.map(({ posts }) => posts)).toEqual([1, 2].map((order) => [note(`first of ${order}`), note(`second of ${order}`)]));
    });

    it('takes no post of a handler that goes on after its timeout, and names the reason in the log', async () => {
      vi.useFakeTimers({ now: Date.parse('2026-12-24T10:00:00.000Z') });
      const ended = attempt(async ({ case: taskCase }) => {
        taskCase.comment('before');
        await new Promise((resolve) => { setTimeout(resolve, 2_500); });
        taskCase.comment('in the last two seconds');
        await new Promise((resolve) => { setTimeout(resolve, 10_000); });
        taskCase.comment('too late');
        return { done: true };
      }, { timeoutSeconds: 1, deadline: '2026-12-24T10:01:00.000Z' });
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await ended).toMatchObject({ error: { code: 'step-timeout' }, posts: [note('before'), note('in the last two seconds')], droppedPosts: [] });
      expect(warnings()).toEqual([]);
      await vi.advanceTimersByTimeAsync(10_000);
      expect(warnings()).toEqual(['Case post dropped: the handler had ended. Await everything that posts to the case.']);
    });

    it('posts no token that the step was given', async () => {
      const token = `wct_${'a1-_'.repeat(10)}xyz`;
      const { posts, droppedPosts } = await attempt(async ({ case: taskCase }) => {
        taskCase.comment(`Asked with https://api.walde.ai/v1/workflow-steps/complete/${token} and ${TOKEN}`);
        taskCase.setTag('token', token);
        taskCase.setCategory(TOKEN as never);
        return { done: true };
      });
      expect(posts).toEqual([
        note('Asked with https://api.walde.ai/v1/workflow-steps/complete/[completion token] and [token]'),
        { kind: 'tag', key: 'token', value: '[completion token]' },
      ]);
      expect(droppedPosts).toMatchObject([{ kind: 'category', message: expect.stringContaining('"[token]" is not a category') }]);
      expect(JSON.stringify(lines)).not.toMatch(/wct_|\.eyJ/);
    });
  });

  describe('and the files of a step', () => {
    const recordingFiles = () => {
      const files: IStepCaseFiles = {
        upload: vi.fn(async (_file: StepCaseFileUpload) => ({ kind: 'uploaded', fileId: 'file-1' }) as const),
        open: vi.fn(async () => OPENED),
      };
      const create = vi.fn((_params: { readonly access: StepCaseFilesAccess; readonly signal: AbortSignal }) => files);
      return { create, dependencies: { caseFactory: createTaskCaseFactory({ create }) } };
    };

    it('go to the platform with the access that the invocation brings, until the signal of the run fires', async () => {
      const { create, dependencies } = recordingFiles();
      const signals: AbortSignal[] = [];
      const result = await attempt(async ({ case: taskCase, signal }) => {
        signals.push(signal);
        await taskCase.attachFile(PDF);
        return { done: (await taskCase.openFile('file-0')) === OPENED };
      }, { caseFiles: CASE_FILES }, dependencies);
      expect(result).toMatchObject({ output: { value: { done: true } }, posts: [{ kind: 'file', fileId: 'file-1', name: 'invoice.pdf' }] });
      expect(create.mock.calls).toEqual([[{ access: CASE_FILES, signal: expect.any(AbortSignal) }]]);
      expect(create.mock.calls[0][0].signal).toBe(signals[0]);
    });

    it('carry no token in the name that they are uploaded and posted with', async () => {
      const { create, dependencies } = recordingFiles();
      const { posts } = await attempt(async ({ case: taskCase }) => {
        await taskCase.attachFile({ ...PDF, name: `invoice ${TOKEN}.pdf` });
        return { done: true };
      }, { caseFiles: CASE_FILES }, dependencies);
      expect(create.mock.results[0].value.upload).toHaveBeenCalledWith(expect.objectContaining({ name: 'invoice [token].pdf' }));
      expect(posts).toMatchObject([{ kind: 'file', name: 'invoice [token].pdf' }]);
    });

    it('go over HTTP in a deployed task', async () => {
      const answers = [
        { status: 200, body: JSON.stringify({ payload: { kind: 'upload', fileId: 'file-1', target: { url: 'https://storage.example/', fields: { policy: 'signed' } } } }) },
        { status: 204, body: null },
      ];
      const fetchImpl = vi.fn(async (_url: string, _init: RequestInit) => {
        const { status, body } = answers.shift()!;
        return new Response(body, { status });
      });
      vi.stubGlobal('fetch', fetchImpl);
      const result = await attempt(async ({ case: taskCase }) => ({ done: (await taskCase.attachFile(PDF)) === 'file-1' }), { caseFiles: CASE_FILES });
      expect(result).toMatchObject({ output: { value: { done: true } }, posts: [{ kind: 'file', fileId: 'file-1', name: 'invoice.pdf' }] });
      expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([CASE_FILES.url, 'https://storage.example/']);
      expect(fetchImpl.mock.calls[0][1].headers).toMatchObject({ Authorization: `Bearer ${TOKEN}` });
    });

    it('fail alone when an older platform names no access', async () => {
      const result = await attempt(async ({ case: taskCase }) => {
        taskCase.comment('one');
        await taskCase.attachFile(PDF);
        return { done: true };
      });
      expect(result).toMatchObject({ error: { code: 'handler-error', message: 'Walde gave this step no access to the files of its case.' }, posts: [note('one')] });
    });

    it('show their token neither in the context nor in a line of the log', async () => {
      const { dependencies } = recordingFiles();
      let shown = '';
      await attempt(async (context) => {
        await context.case.attachFile(PDF);
        shown = `${inspect(context, { depth: 9, showHidden: true })}${JSON.stringify(context.case)}`;
        context.logger.info('all of it', { context });
        return { done: true };
      }, { caseFiles: CASE_FILES }, dependencies);
      expect(shown).toContain('StepCase');
      expect(lines.map(({ message }) => message)).toContain('all of it');
      expect(`${shown}${JSON.stringify(lines)}`).not.toContain(TOKEN);
    });
  });

  /**
   * The question of a human step (#2061) is an output that the engine will
   * take only from the message. So the largest one has to fit beside all that
   * a step can post and drop. The messages of dropped posts quote what the step
   * gave, in any characters.
   */
  it.each([
    ['of four bytes', '\u{1F600}'],
    ['of three bytes', '\u6F22'],
    ['that no text can show', '\u0001'],
    ['that are halves of one', '\uD800'],
    ['that JSON escapes', '"'],
  ])('leaves a question of 800 characters in the message, whatever the step posts: %s', async (_, character) => {
    const bytesOf = (value: unknown): number => Buffer.byteLength(JSON.stringify(value), 'utf8');
    const question = { to: { kind: 'email', email: `${'a'.repeat(64)}@${'b'.repeat(255)}` }, text: character.repeat(800) };
    const long = Array.from({ length: 15 }, () => note('x'.repeat(2_000)));
    const last = 'x'.repeat(32_768 - bytesOf([...long, note('')]));
    const ask: Handler = async ({ case: taskCase }) => {
      long.forEach(() => taskCase.comment('x'.repeat(2_000)));
      taskCase.comment(last);
      Array.from({ length: 21 }).forEach(() => taskCase.setCategory(character.repeat(400)));
      return question;
    };
    const handler = handlerOf(taskOf(ask, { outputSchema: z.unknown() }));
    const { posts, droppedPosts, output } = (await handler.handle(stepInvocation({ input: { kind: 'inline', value: { order: 7 } } }), LAMBDA_HOST)) as StepResultV1;
    expect(bytesOf(posts)).toBe(32_768);
    // One less than 300 where a character takes two places and would be split.
    expect((droppedPosts ?? []).map(({ message }) => message.length)).toEqual(new Array(20).fill(character.length === 2 ? 299 : 300));
    expect(bytesOf(question) + bytesOf(posts) + bytesOf(droppedPosts)).toBeLessThanOrEqual(65_536);
    expect(output).toEqual({ kind: 'inline', value: question });
  });

  it('writes the posts of a task outside a workflow to its log', async () => {
    const api = taskOf(async ({ case: taskCase }) => { taskCase.comment('one'); return {}; }, { taskKind: 'api', triggers: undefined, outputSchema: undefined, inputSchema: z.unknown() });
    const request = {
      rawPath: '/_walde/api/create-order', routeKey: 'GET /_walde/api/create-order', headers: {},
      requestContext: { requestId: 'req-1', http: { method: 'GET', path: '/_walde/api/create-order', sourceIp: '203.0.113.7', userAgent: 'test' } },
    };
    expect(await handlerOf(api).handle(request, LAMBDA_HOST)).toMatchObject({ statusCode: 200 });
    expect(lines.filter(({ message }) => message === 'Case post, only logged: this run has no case')).toMatchObject([{ post: note('one') }]);
  });
});
