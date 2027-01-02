import { describe, expect, it, vi } from 'vitest';

import { WaldeCaseError, WaldeConfigurationError, WaldeSystemError, WaldeUserError, WaldeWorkflowError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import { DeployedTaskAccess } from '../deployed-task-access';
import { DeployedTaskCaseRepositoryFactory } from '../deployed-task-case-repository-factory';
import { HttpTaskCaseRepository } from '../http-task-case-repository';
import { ENDPOINT, json, network, type Reply, silent, text, unreachable } from './task-call-fixtures';

const INVOCATION: TaskCaseInvocation = { task: 'my-requests', ownCase: null, signal: new AbortController().signal };
const DONE = { id: 'case-1', reference: 7 };
const done = json(200, { payload: DONE });
const busy = json(409, { message: 'case/busy: The case is busy.' });
const oldToken = json(401, { message: 'task/token-invalid: No.' });

function repository(replies: readonly Reply[], { limits = {}, invocation = {}, token = async (): Promise<string> => 'secret-token' }: {
  readonly limits?: object; readonly invocation?: Partial<TaskCaseInvocation>; readonly token?: () => Promise<string>;
} = {}) {
  const net = network(replies, limits);
  const tokens = { token: vi.fn(token), forget: vi.fn() };
  return { ...net, tokens, cases: new HttpTaskCaseRepository({ ...net.dependencies, endpoint: ENDPOINT, tokens }, { ...INVOCATION, ...invocation }) };
}

type Cases = HttpTaskCaseRepository;
type Call = (cases: Cases) => Promise<unknown>;

/** Every operation, with what it comes to when nobody answers. */
const OPERATIONS: readonly (readonly [string, Call, 'read' | 'repeated change' | 'single change'])[] = [
  ['list', async (cases) => await cases.onSite('list', {}), 'read'],
  ['categories', async (cases) => await cases.onSite('categories', {}), 'read'],
  ['get', async (cases) => await cases.onCase('7', 'get', {}), 'read'],
  ['events', async (cases) => await cases.onCase('7', 'events', {}), 'read'],
  ['files', async (cases) => await cases.onCase('7', 'files', {}), 'read'],
  ['open-file', async (cases) => await cases.onCase('7', 'open-file', { fileId: 'file-1' }), 'read'],
  ['start-upload', async (cases) => await cases.onCase('7', 'start-upload', { name: 'a.txt', contentType: 'text/plain', sizeBytes: 1 }), 'read'],
  ['start-execution', async (cases) => await cases.onSite('start-execution', { requestId: 'r-1', workflow: 'refund', state: {} }), 'repeated change'],
  ['edit', async (cases) => await cases.onCase('7', 'edit', { changes: [] }), 'repeated change'],
  ['set-status', async (cases) => await cases.onCase('7', 'set-status', { status: 'in-work' }), 'repeated change'],
  ['attach-file', async (cases) => await cases.onCase('7', 'attach-file', { fileId: 'file-1', name: 'a.txt' }), 'repeated change'],
  ['assign', async (cases) => await cases.onCase('7', 'assign', { user: { scope: 'walde', userId: 'u-1' } }), 'single change'],
  ['comment', async (cases) => await cases.onCase('7', 'comment', { text: 'Hello' }), 'single change'],
  ['resolve', async (cases) => await cases.onCase('7', 'resolve', { resolution: 'completed' }), 'single change'],
  ['reopen', async (cases) => await cases.onCase('7', 'reopen', { reason: 'Replied' }), 'single change'],
  ['pause', async (cases) => await cases.onCase('7', 'pause', { reason: 'Wrong price' }), 'single change'],
  ['resume', async (cases) => await cases.onCase('7', 'resume', {}), 'single change'],
  ['cancel', async (cases) => await cases.onCase('7', 'cancel', {}), 'single change'],
  ['delete', async (cases) => await cases.onCase('7', 'delete', {}), 'single change'],
];
const list: Call = async (cases) => await cases.onSite('list', {});
const comment: Call = async (cases) => await cases.onCase('7', 'comment', { text: 'Hello' });

async function failureOf(work: Promise<unknown>): Promise<WaldeError> {
  try {
    await work;
  } catch (error) {
    return error as WaldeError;
  }
  throw new Error('it did not fail');
}

describe('HttpTaskCaseRepository', () => {
  it('names the task and the token, and never the site', async () => {
    const { cases, sent } = repository([done, done]);
    expect(await cases.onSite('list', { limit: 5 })).toEqual(DONE);
    expect(await cases.onCase('case/1', 'comment', { text: 'Hello' })).toEqual(DONE);
    const headers = { 'Content-Type': 'application/json', 'Authorization': 'Bearer secret-token', 'Walde-Task': 'my-requests' };
    expect(sent.map(({ url, body, headers: given }) => ({ url, body, headers: given }))).toEqual([
      { url: `${ENDPOINT}/v1/task/cases/operations`, headers, body: { op: 'list', limit: 5 } },
      { url: `${ENDPOINT}/v1/task/cases/case%2F1/operations`, headers, body: { op: 'comment', text: 'Hello' } },
    ]);
  });

  it('names the case that a step runs for', async () => {
    const { cases, sent } = repository([done], { invocation: { ownCase: 'case-1' } });
    await comment(cases);
    expect(sent[0].headers['Walde-Own-Case']).toBe('case-1');
  });

  describe('when nobody answers', () => {
    it.each(OPERATIONS.map(([op, call, kind]) => [op, kind, call] as const))('%s goes on as a %s', async (op, kind, call) => {
      const isSingle = kind === 'single change';

      const again = repository([unreachable, text(502, ''), done]);
      const outcome = isSingle ? await failureOf(call(again.cases)) : await call(again.cases);
      expect(again.sent).toHaveLength(isSingle ? 1 : 3);
      expect(again.pauses).toEqual(isSingle ? [] : [500, 1_500]);
      if (!isSingle) {
        expect(outcome).toEqual(DONE);
        // The same bytes each time, so that a start is found by its request id.
        expect(new Set(again.sent.map(({ init }) => init.body)).size).toBe(1);
      }

      const never = repository([unreachable, unreachable, unreachable]);
      const error = await failureOf(call(never.cases));
      expect(error).toBeInstanceOf(WaldeSystemError);
      expect(error.message).toBe(`Walde did not confirm the operation "${op}" on cases: it could not be reached (ECONNRESET).${
        kind === 'read' ? '' : ' Whether it was done is unknown, so look at the case before you run it again.'}`);
      expect(JSON.stringify([error.message, error.details, error.cause])).not.toContain('secret-token');
    });

    it.each(OPERATIONS)('%s runs again while the case is busy, because nothing was done', async (_, call) => {
      const { cases, sent } = repository([busy, busy, done]);
      expect(await call(cases)).toEqual(DONE);
      expect(sent).toHaveLength(3);
    });

    it('reads a 200 without a payload as no answer', async () => {
      const error = await failureOf(comment(repository([json(200, {})]).cases));
      expect(error.message).toContain('its answer could not be read. Whether it was done is unknown');
    });

    it('stops when the time of the operation is over, also during a pause', async () => {
      const slow = repository([silent], { limits: { operationMs: 5 } });
      expect((await failureOf(list(slow.cases))).message).toContain('it did not answer in time');
      expect(slow.pauses).toEqual([]);
    });
  });

  describe('the token', () => {
    it('is renewed once when the platform no longer takes it, also for a change, because nothing was done', async () => {
      const names = ['old', 'new'];
      const { cases, sent, tokens, pauses } = repository([oldToken, done], { token: async () => names.shift()! });
      expect(await comment(cases)).toEqual(DONE);
      expect(tokens.forget.mock.calls).toEqual([['old']]);
      expect(sent.map(({ headers }) => headers.Authorization)).toEqual(['Bearer old', 'Bearer new']);
      expect(pauses).toEqual([]);
    });

    it('is a matter of a new push when the platform refuses the second too', async () => {
      const { cases, sent } = repository([oldToken, oldToken]);
      const error = await failureOf(list(cases));
      expect(error).toBeInstanceOf(WaldeConfigurationError);
      expect(error.message).toBe('This task could not be identified. Push the site again.');
      expect(sent).toHaveLength(2);
    });

    it('is not waited for longer than the operation may take, and nothing is sent without it', async () => {
      const { cases, sent } = repository([], { limits: { operationMs: 5 }, token: async () => await new Promise<string>(() => undefined) });
      const error = await failureOf(comment(cases));
      expect(error).toBeInstanceOf(WaldeSystemError);
      expect(error.message).toBe('This task could not identify itself to Walde in time, so nothing was read or changed.');
      expect(sent).toEqual([]);
    });
  });

  describe('what the platform refuses', () => {
    it.each<[string, Reply, abstract new (...args: never[]) => WaldeError, object]>([
      ['the grant that is missing', json(403, { message: 'case/grant-missing: The task "my-requests" does not grant read on cases.' }), WaldeCaseError,
        { reason: 'grant-missing', message: 'The task "my-requests" does not grant read on cases.', details: { operation: 'list', status: 403 } }],
      ['the own case', json(403, { message: 'case/own-case: A step cannot do this.' }), WaldeCaseError, { reason: 'own-case' }],
      ['an unknown case', json(404, { message: 'case/not-found: No case.' }), WaldeCaseError, { reason: 'not-found' }],
      ['the rate of the site', json(429, { message: 'case/too-many-requests: Wait a minute.' }), WaldeCaseError, { reason: 'too-many-requests', message: 'Wait a minute.' }],
      ['the rate of the gateway', json(429, { message: 'Too Many Requests' }), WaldeCaseError,
        { reason: 'too-many-requests', message: 'Walde has too many case calls at the moment. Try again in a minute.' }],
      ['the state of a run', json(400, { message: 'workflow/invalid-state: The state is wrong.', issues: [{ path: 'amount', message: 'is missing' }] }), WaldeWorkflowError,
        { reason: 'invalid-state', issues: [{ path: 'amount', message: 'is missing' }] }],
      ['a run that others change at the same time', json(409, { message: 'workflow/busy: Try again.' }), WaldeWorkflowError, { reason: 'busy' }],
      ['a run that is over', json(409, { message: 'workflow/run-ended: This run has ended.' }), WaldeWorkflowError, { reason: 'run-ended' }],
      ['a reason that this version does not know', json(409, { message: 'case/brand-new: The sentence.' }), WaldeUserError, { message: 'The sentence.' }],
      ['anything without a reason', json(413, { message: 'Request Too Long' }), WaldeSystemError, { message: 'Walde answered 413 to the operation "list" on cases.' }],
    ])('is an error for %s, and is not asked again', async (_, reply, type, members) => {
      const { cases, sent } = repository([reply]);
      const error = await failureOf(list(cases));
      expect(error).toBeInstanceOf(type);
      expect(error).toMatchObject(members);
      expect(sent).toHaveLength(1);
    });
  });

  describe('the upload of a file', () => {
    const TARGET = { method: 'POST', url: 'https://storage.example/cases?signature=secret', fields: { key: 'staged' }, expiresAt: '2026-12-24T10:10:00.000Z' } as const;
    const FILE = new Blob(['one'], { type: 'text/plain' });

    it('sends the form to the storage, without the token', async () => {
      const { cases, sent } = repository([() => new Response(null, { status: 204 })]);
      expect(await cases.upload(TARGET, FILE)).toBe('uploaded');
      const [{ url, init }] = sent;
      expect([url, init.headers]).toEqual([TARGET.url, undefined]);
      expect([...(init.body as FormData).keys()]).toEqual(['key', 'file']);
    });

    it('says when the storage no longer takes the target', async () => {
      const { cases } = repository([text(403, '<Error><Code>AccessDenied</Code></Error>')]);
      expect(await cases.upload(TARGET, FILE)).toBe('ended');
    });

    it('is not on the case when the storage fails three times, and the error names no address', async () => {
      const { cases, sent } = repository([text(503, ''), unreachable, text(503, '')]);
      const error = await failureOf(cases.upload(TARGET, FILE));
      expect(error).toBeInstanceOf(WaldeSystemError);
      expect(error.message).toBe('The file could not be uploaded, so it is not on the case: the storage answered 503.');
      expect(sent).toHaveLength(3);
    });

    it('ends with the invocation, and not with the time of the calls', async () => {
      const end = new AbortController();
      const { cases } = repository([silent], { invocation: { signal: end.signal }, limits: { operationMs: 1 } });
      const upload = failureOf(cases.upload(TARGET, FILE));
      await new Promise((later) => setTimeout(later, 10));
      end.abort();
      expect((await upload).message).toBe('The file could not be uploaded, so it is not on the case: the time of the task was over.');
    });
  });
});

describe('DeployedTaskCaseRepositoryFactory', () => {
  const LAMBDA = { AWS_LAMBDA_FUNCTION_NAME: 'site-1-my-requests', WALDE_API_ENDPOINT: ENDPOINT };
  const IDENTITY = { authorization: 'signed', date: '20261224T100000Z', securityToken: 'the-session-token' };
  const token = json(200, { payload: { token: 'secret-token', expiresAt: '2026-12-24T10:10:00.000Z' } });

  function factory(environment: Readonly<Record<string, string>>, replies: readonly Reply[] = []) {
    const net = network(replies);
    const sign = vi.fn(async () => IDENTITY);
    return { ...net, sign, factory: new DeployedTaskCaseRepositoryFactory(new DeployedTaskAccess({ ...net.dependencies, readEnvironment: (name) => environment[name], signer: { sign } })) };
  }

  it.each([['a Lambda', LAMBDA], ['a container', { WALDE_ACCESS_ID: 'access-1', WALDE_API_ENDPOINT: ENDPOINT }]])('reaches the cases from %s, with one token for all invocations', async (_, environment) => {
    const deployed = factory(environment, [token, done, done]);
    await deployed.factory.create(INVOCATION).onSite('list', {});
    await deployed.factory.create({ ...INVOCATION, task: 'other' }).onSite('list', {});
    expect(deployed.sent.map(({ url, headers }) => [url.slice(ENDPOINT.length), headers['Walde-Task']])).toEqual([
      ['/v1/task/token', undefined], ['/v1/task/cases/operations', 'my-requests'], ['/v1/task/cases/operations', 'other'],
    ]);
  });

  it.each([
    ['a machine of a developer', { AWS_ACCESS_KEY_ID: 'AKIADEVELOPER', AWS_PROFILE: 'work', WALDE_API_ENDPOINT: ENDPOINT }],
    ['an empty name', { AWS_LAMBDA_FUNCTION_NAME: '', WALDE_API_ENDPOINT: ENDPOINT }],
  ])('refuses on %s, and signs nothing with the credentials there', (_, environment) => {
    const local = factory(environment);
    expect(() => local.factory.create(INVOCATION)).toThrow('Cases are not available here. Push this task and call it on the site.');
    expect(local.sign).not.toHaveBeenCalled();
  });

  it.each([{ AWS_LAMBDA_FUNCTION_NAME: 'f' }, { AWS_LAMBDA_FUNCTION_NAME: 'f', WALDE_API_ENDPOINT: '' }])('asks for a push when the platform wrote no address', (environment) => {
    expect(() => factory(environment).factory.create(INVOCATION)).toThrow(WaldeConfigurationError);
    expect(() => factory(environment).factory.create(INVOCATION)).toThrow('WALDE_API_ENDPOINT is not set, so this task cannot reach the cases. Push the site again.');
  });
});
