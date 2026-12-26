import { describe, expect, it, vi } from 'vitest';

import { WaldeCaseError, WaldeSystemError, WaldeUsageError, WaldeUserError, WaldeWorkflowError } from '@/sdk/domain/errors';
import type { ILocalEngine, LocalAnswer, LocalTaskCaseRequest } from '@/sdk/domain/ports/out/local-engine';
import type { TaskCaseCaller } from '@/sdk/domain/ports/out/task-case-repository';

import { LocalTaskCaseRepositoryFactory } from '../local-task-case-repository-factory';

const CALLER: TaskCaseCaller = { task: 'triage', ownCase: 'case-1', capabilities: ['read'], signal: new AbortController().signal };

function factoryOver(answer: () => Promise<LocalAnswer>, fetchImpl: typeof fetch = vi.fn()) {
  const operateForTask = vi.fn((_: LocalTaskCaseRequest) => answer());
  const factory = new LocalTaskCaseRepositoryFactory({
    engine: () => ({ operateForTask }) as unknown as ILocalEngine,
    fetchImpl,
    pause: async () => undefined,
  });
  return { cases: factory.create(CALLER), operateForTask };
}

const refusing = (message: string, status = 409): (() => Promise<LocalAnswer>) => async () => ({ kind: 'refused', status, message, issues: [{ path: 'state.a', message: 'No.' }] });
const failureOf = async (work: Promise<unknown>): Promise<unknown> => await work.then(() => null, (error: unknown) => error);

describe('LocalTaskCaseRepositoryFactory', () => {
  it('asks the engine as the task that runs, with what the task grants', async () => {
    const { cases, operateForTask } = factoryOver(async () => ({ kind: 'done', status: 200, payload: { items: [] } }));

    expect(await cases.onSite('list', { status: undefined } as never)).toEqual({ items: [] });
    await cases.onCase('7', 'get', {});

    const caller = { task: 'triage', ownCase: 'case-1', capabilities: ['read'] };
    expect(operateForTask.mock.calls).toStrictEqual([
      [{ caller, caseAddress: null, body: { op: 'list' } }],
      [{ caller, caseAddress: '7', body: { op: 'get' } }],
    ]);
  });

  it('answers a refusal with the error that the deployed site gives', async () => {
    const refused = async (message: string): Promise<unknown> => await failureOf(factoryOver(refusing(message)).cases.onCase('7', 'comment', { text: 'Hi' } as never));

    expect(await refused('case/not-found: There is no case 7.')).toEqual(expect.objectContaining({ reason: 'not-found', message: 'There is no case 7.' }));
    expect(await refused('case/not-found: There is no case 7.')).toBeInstanceOf(WaldeCaseError);
    expect(await refused('workflow/invalid-state: The state does not fit.')).toBeInstanceOf(WaldeWorkflowError);
    expect(await refused('workflow/invalid-state: The state does not fit.')).toMatchObject({ issues: [{ path: 'state.a', message: 'No.' }] });
    expect(await refused('case/new-reason: Something new.')).toBeInstanceOf(WaldeUserError);
    expect(await refused('Out of order')).toBeInstanceOf(WaldeSystemError);
  });

  it('says that walde dev failed when the engine does', async () => {
    const { cases } = factoryOver(async () => { throw new Error('The disk is full.'); });

    const failure = await failureOf(cases.onSite('categories', {}));

    expect(failure).toBeInstanceOf(WaldeSystemError);
    expect((failure as Error).message).toBe('walde dev could not run the operation "categories" on cases: The disk is full.');
  });

  it('sends a file to the address that the engine gave, and says when that has ended', async () => {
    const target = { url: 'http://localhost:4000/_walde/dev/objects/t', fields: { key: 'k' } } as never;
    const fetchImpl = vi.fn().mockResolvedValueOnce(new Response(null, { status: 204 })).mockResolvedValueOnce(new Response(null, { status: 403 }));
    const { cases } = factoryOver(async () => ({ kind: 'done', status: 200, payload: {} }), fetchImpl);

    expect(await cases.upload(target, new Blob(['a']))).toBe('uploaded');
    expect(await cases.upload(target, new Blob(['a']))).toBe('ended');
    expect(fetchImpl.mock.calls[0][0]).toBe('http://localhost:4000/_walde/dev/objects/t');
  });

  it('passes on why there are no cases', () => {
    const factory = new LocalTaskCaseRepositoryFactory({ engine: () => { throw new WaldeUsageError('No cases.'); }, fetchImpl: vi.fn(), pause: async () => undefined });

    expect(() => factory.create(CALLER)).toThrow('No cases.');
  });
});
