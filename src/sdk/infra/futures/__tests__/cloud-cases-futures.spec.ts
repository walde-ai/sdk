import { describe, expect, it, vi } from 'vitest';

import type { WaldeCase } from '@/sdk/domain/entities/case/walde-case';
import { type WaldeCaseCapability, WaldeCases } from '@/sdk/domain/entities/grant/case-grant';
import { CASE_OPERATION_CAPABILITY, CASES_OPERATION_CAPABILITY } from '@/sdk/domain/entities/grant/case-operation-capability';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeCaseAccessError, WaldeCaseError, WaldeSystemError, WaldeUsageError } from '@/sdk/domain/errors';
import { RunCloudCaseOperation } from '@/sdk/domain/interactors/cases/run-cloud-case-operation';
import type { WaldeCaseResolvable } from '@/sdk/domain/ports/in/cloud-case-operations';
import type { ITaskCaseRepository, TaskCaseInvocation } from '@/sdk/domain/ports/out/task-case-repository';
import { CloudCaseFuture } from '../cloud-case-future';
import { CloudCasesFuture } from '../cloud-cases-future';

const ANNA = { id: 'user-7', pool: 'customers' };
const ANNA_IN_CASES = { scope: 'pool', pool: 'customers', userId: 'user-7' };
const CASE = { id: 'case-1', reference: 7, title: 'Late parcel', requester: { kind: 'user', user: ANNA_IN_CASES } } as WaldeCase;
const REFERENCE = { id: 'case-1', reference: 7 };
const TARGET = { method: 'POST', url: 'https://storage.example', fields: { key: 'staged' }, expiresAt: '2026-12-23T10:10:00.000Z' };
const UPLOAD = { kind: 'upload', fileId: 'file-1', target: TARGET };
const INVOCATION: TaskCaseInvocation = { task: 'my-requests', ownCase: null, signal: new AbortController().signal };
const ALL: readonly WaldeCaseCapability[] = ['read', 'write', 'manage', 'runs', 'delete'];

const grantOf = (capabilities: readonly WaldeCaseCapability[]) =>
  capabilities.map((capability) => WaldeCases.grant()[capability]());

/** The chains of a handler with these grants, over a repository that answers these values one after the other. */
function chains({ capabilities = ALL, answers = [] }: { readonly capabilities?: readonly WaldeCaseCapability[]; readonly answers?: readonly unknown[] } = {}) {
  const queue = [...answers];
  const answer = async (): Promise<unknown> => {
    const next = queue.shift();
    if (next instanceof Error) {
      throw next;
    }
    return next;
  };
  const cases = { onSite: vi.fn(answer), onCase: vi.fn(answer), upload: vi.fn(answer) };
  const create = vi.fn((_: TaskCaseInvocation) => cases as unknown as ITaskCaseRepository);
  const operations = new RunCloudCaseOperation({
    grants: WaldeGrantSet.fromPermissions(grantOf(capabilities), 'MyRequests'),
    repositories: () => ({ create }),
    invocation: () => INVOCATION,
  });
  return { cases, create, all: new CloudCasesFuture(operations), one: new CloudCaseFuture({ operations, address: '7' }) };
}

type Chains = ReturnType<typeof chains>;
type Start = (chain: Chains) => WaldeCaseResolvable<unknown>;

const ON_CASES: Readonly<Record<keyof typeof CASES_OPERATION_CAPABILITY, Start>> = {
  list: ({ all }) => all.list(),
  categories: ({ all }) => all.categories(),
  startExecution: ({ all }) => all.startExecution({ workflow: 'refund', state: {} }),
};
const ON_CASE: Readonly<Record<keyof typeof CASE_OPERATION_CAPABILITY, Start>> = {
  get: ({ one }) => one.get(),
  events: ({ one }) => one.events(),
  files: ({ one }) => one.files(),
  openFile: ({ one }) => one.openFile({ id: 'file-1' }),
  comment: ({ one }) => one.comment({ text: 'Hello' }),
  setTitle: ({ one }) => one.setTitle('Late parcel'),
  setCategory: ({ one }) => one.setCategory('orders/late'),
  setTag: ({ one }) => one.setTag('vip', 'yes'),
  removeTag: ({ one }) => one.removeTag('vip'),
  edit: ({ one }) => one.edit([]),
  attachFile: ({ one }) => one.attachFile({ name: 'a.txt', contentType: 'text/plain', body: new Uint8Array() }),
  assign: ({ one }) => one.assign({ user: ANNA }),
  setStatus: ({ one }) => one.setStatus({ status: 'in-work' }),
  resolveAs: ({ one }) => one.resolveAs({ resolution: 'completed' }),
  reopen: ({ one }) => one.reopen({ reason: 'Customer replied' }),
  startExecution: ({ one }) => one.startExecution({ workflow: 'refund', state: {} }),
  pauseExecution: ({ one }) => one.pauseExecution({ reason: 'The price list is wrong' }),
  resumeExecution: ({ one }) => one.resumeExecution(),
  cancelExecution: ({ one }) => one.cancelExecution(),
  delete: ({ one }) => one.delete(),
};
const EVERY_OPERATION: readonly (readonly [string, WaldeCaseCapability, Start])[] = [
  ...Object.entries(ON_CASES).map(([name, start]) => [`cases().${name}`, CASES_OPERATION_CAPABILITY[name as keyof typeof ON_CASES], start] as const),
  ...Object.entries(ON_CASE).map(([name, start]) => [`case().${name}`, CASE_OPERATION_CAPABILITY[name as keyof typeof ON_CASE], start] as const),
];

describe('the grant of a handler on cases', () => {
  it.each(EVERY_OPERATION)('is checked for %s, which needs %s, before anything is asked', async (operation, capability, start) => {
    const others = ALL.filter((one) => one !== capability);
    const refused = chains({ capabilities: others });

    const error = (await start(refused).resolve()).unwrapErr();

    expect(error).toBeInstanceOf(WaldeCaseAccessError);
    expect(error.message).toBe(`The handler MyRequests does not grant ${capability} on cases, which ${operation} needs. Add WaldeCases.grant().${capability}() to its readonly permissions.`);
    expect(error.details).toEqual({ handler: 'MyRequests', operation, capability, grantedCapabilities: others });
    expect(refused.create).not.toHaveBeenCalled();
  });

  it.each(EVERY_OPERATION)('lets %s through with %s alone', async (_, capability, start) => {
    const allowed = chains({ capabilities: [capability], answers: [UPLOAD, 'uploaded', {}] });
    await start(allowed).resolve();
    expect(allowed.create.mock.calls).toEqual([[{ ...INVOCATION, capabilities: [capability] }]]);
  });
});

describe('this.cloud().cases()', () => {
  it('lists cases whose requester can be compared', async () => {
    const { all, cases } = chains({ answers: [{ items: [CASE], nextCursor: 'c2' }] });

    const page = (await all.list({ requester: ANNA, limit: 20 }).resolve()).unwrap();

    expect(cases.onSite.mock.calls).toEqual([['list', { requester: ANNA_IN_CASES, limit: 20 }]]);
    expect(page).toMatchObject({ items: [{ id: 'case-1', title: 'Late parcel' }], nextCursor: 'c2' });
    expect(page.items[0].requester.is(ANNA)).toBe(true);
  });

  it('refuses a filter that is undefined before any request', async () => {
    const { all, cases } = chains();
    const error = (await all.list({ requester: undefined }).resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeUsageError);
    expect(cases.onSite).not.toHaveBeenCalled();
  });

  it('answers the paths of the categories', async () => {
    const { all } = chains({ answers: [{ paths: ['orders', 'orders/late'] }] });
    expect((await all.categories().resolve()).unwrap()).toEqual(['orders', 'orders/late']);
  });

  it('starts a run for the people it is given, once for each resolve()', async () => {
    const started = { executionId: 'run-1', repeated: false, case: REFERENCE };
    const { all, cases } = chains({ answers: [started, started, started] });
    const start = all.startExecution({ workflow: 'refund', state: { message: 'Hello' }, requester: { external: 'anna@example.com' }, onBehalfOf: ANNA });

    expect((await start.resolve()).unwrap()).toEqual(started);
    await start.resolve();
    await all.startExecution({ workflow: 'refund', state: {}, requestId: 'mine' }).resolve();

    const sent = cases.onSite.mock.calls.map((call: readonly unknown[]) => call[1] as { readonly requestId: string });
    expect(sent[0]).toEqual({
      workflow: 'refund', state: { message: 'Hello' }, requester: { external: 'anna@example.com' }, onBehalfOf: ANNA_IN_CASES, requestId: expect.stringMatching(/^[0-9A-Z]{26}$/),
    });
    expect(sent[1].requestId).not.toBe(sent[0].requestId);
    expect(sent[2]).toEqual({ workflow: 'refund', state: {}, requestId: 'mine' });
  });
});

describe('this.cloud().case(...)', () => {
  it('answers the case with a requester that can be compared', async () => {
    const { one } = chains({ answers: [CASE] });
    const item = (await one.get().resolve()).unwrap();
    expect(item.requester.is(ANNA)).toBe(true);
    expect(item.requester.is({ id: 'user-8', pool: 'customers' })).toBe(false);
  });

  it('reads its log and its files', async () => {
    const page = { items: [], nextCursor: '', followCursor: 'f1' };
    const opened = { file: { id: 'file-1' }, target: { url: 'https://storage.example/file-1', expiresAt: '2026-12-23T10:05:00.000Z' } };
    const { one, cases } = chains({ answers: [page, { items: [{ id: 'file-1' }] }, opened] });

    expect((await one.events({ channel: 'worklog', cursor: undefined }).resolve()).unwrap()).toEqual(page);
    expect((await one.files().resolve()).unwrap()).toEqual([{ id: 'file-1' }]);
    expect((await one.openFile({ id: 'file-1' }).resolve()).unwrap()).toEqual(opened);
    expect(cases.onCase.mock.calls).toEqual([['7', 'events', { channel: 'worklog' }], ['7', 'files', {}], ['7', 'open-file', { fileId: 'file-1' }]]);
  });

  it.each<[string, Start, string, object]>([
    ['comment', ({ one }) => one.comment({ text: 'Hello', kind: 'decision', onBehalfOf: ANNA }), 'comment', { text: 'Hello', kind: 'decision' }],
    ['setTitle', ({ one }) => one.setTitle('Late', { onBehalfOf: ANNA }), 'edit', { changes: [{ kind: 'title', title: 'Late' }] }],
    ['setCategory', ({ one }) => one.setCategory('orders', { onBehalfOf: ANNA }), 'edit', { changes: [{ kind: 'category', category: 'orders' }] }],
    ['setTag', ({ one }) => one.setTag('vip', 'yes', { onBehalfOf: ANNA }), 'edit', { changes: [{ kind: 'set-tag', key: 'vip', value: 'yes' }] }],
    ['removeTag', ({ one }) => one.removeTag('vip', { onBehalfOf: ANNA }), 'edit', { changes: [{ kind: 'remove-tag', key: 'vip' }] }],
    ['edit', ({ one }) => one.edit([{ kind: 'title', title: 'Late' }], { onBehalfOf: ANNA }), 'edit', { changes: [{ kind: 'title', title: 'Late' }] }],
    ['assign', ({ one }) => one.assign({ user: ANNA, onBehalfOf: ANNA }), 'assign', { user: ANNA_IN_CASES }],
    ['setStatus', ({ one }) => one.setStatus({ status: 'pending', reason: 'Courier', onBehalfOf: ANNA }), 'set-status', { status: 'pending', reason: 'Courier' }],
    ['resolveAs', ({ one }) => one.resolveAs({ resolution: 'completed', note: 'Refunded', onBehalfOf: ANNA }), 'resolve', { resolution: 'completed', note: 'Refunded' }],
    ['reopen', ({ one }) => one.reopen({ reason: 'Replied', onBehalfOf: ANNA }), 'reopen', { reason: 'Replied' }],
    ['startExecution', ({ one }) => one.startExecution({ workflow: 'refund', state: {}, requestId: 'r-1', onBehalfOf: ANNA }), 'start-execution', { workflow: 'refund', state: {}, requestId: 'r-1' }],
    ['pauseExecution', ({ one }) => one.pauseExecution({ reason: 'Wrong price', onBehalfOf: ANNA }), 'pause', { reason: 'Wrong price' }],
    ['resumeExecution', ({ one }) => one.resumeExecution({ onBehalfOf: ANNA }), 'resume', {}],
    ['cancelExecution', ({ one }) => one.cancelExecution({ onBehalfOf: ANNA }), 'cancel', {}],
    ['delete', ({ one }) => one.delete({ onBehalfOf: ANNA }), 'delete', {}],
  ])('%s sends its operation with the person it is for', async (_, start, op, members) => {
    const chain = chains({ answers: [REFERENCE] });
    expect((await start(chain).resolve()).unwrap()).toEqual(REFERENCE);
    expect(chain.cases.onCase.mock.calls).toEqual([['7', op, { ...members, onBehalfOf: ANNA_IN_CASES }]]);
  });

  it('changes the latest run of the case, or the one that is named', async () => {
    const { one, cases } = chains({ answers: [REFERENCE, REFERENCE, REFERENCE, REFERENCE] });
    await one.pauseExecution({ reason: 'Wrong price', executionId: 'run-1' }).resolve();
    await one.resumeExecution({ executionId: 'run-1' }).resolve();
    await one.cancelExecution({ executionId: 'run-1' }).resolve();
    await one.cancelExecution().resolve();
    expect(cases.onCase.mock.calls).toEqual([
      ['7', 'pause', { reason: 'Wrong price', executionId: 'run-1' }], ['7', 'resume', { executionId: 'run-1' }], ['7', 'cancel', { executionId: 'run-1' }], ['7', 'cancel', {}],
    ]);
  });

  it('refuses a person that is none before any request, as an optional this.user() is', async () => {
    const { one, cases } = chains();
    const option = { value: ANNA } as unknown as typeof ANNA;
    for (const future of [one.comment({ text: 'Hello', onBehalfOf: option }), one.assign({ user: option }), one.cancelExecution({ onBehalfOf: option }), one.delete({ onBehalfOf: option })]) {
      expect((await future.resolve()).unwrapErr()).toBeInstanceOf(WaldeUsageError);
    }
    expect(cases.onCase).not.toHaveBeenCalled();
  });

  it('hands on what the platform refuses', async () => {
    const refusal = new WaldeCaseError('own-case', 'A step cannot resolve the case it runs for.');
    const { one } = chains({ answers: [refusal] });
    expect((await one.resolveAs({ resolution: 'completed' }).resolve()).unwrapErr()).toBe(refusal);
  });
});

describe('attachFile', () => {
  const file = { name: 'invoice.pdf', contentType: 'application/pdf', body: new TextEncoder().encode('one') };

  it.each([['bytes', file.body], ['a blob of another type', new Blob(['one'], { type: 'text/plain' })]])('uploads %s and attaches the file for the person', async (_, body) => {
    const { one, cases, create } = chains({ answers: [UPLOAD, 'uploaded', { id: 'file-1' }] });

    expect((await one.attachFile({ ...file, body, onBehalfOf: ANNA }).resolve()).unwrap()).toEqual({ id: 'file-1' });

    expect(cases.onCase.mock.calls).toEqual([
      ['7', 'start-upload', { name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 3 }],
      ['7', 'attach-file', { fileId: 'file-1', name: 'invoice.pdf', onBehalfOf: ANNA_IN_CASES }],
    ]);
    const [[target, blob]] = cases.upload.mock.calls as unknown as readonly [readonly [unknown, Blob]];
    expect(target).toEqual(TARGET);
    expect(blob.type).toBe('application/pdf');
    await expect(blob.text()).resolves.toBe('one');
    // One repository, so that all calls share one limit of time.
    expect(create).toHaveBeenCalledOnce();
  });

  it('uploads nothing when the case has the file', async () => {
    const { one, cases } = chains({ answers: [{ kind: 'attached', file: { id: 'file-0', name: 'invoice.pdf' } }] });
    expect((await one.attachFile(file).resolve()).unwrap()).toEqual({ id: 'file-0' });
    expect(cases.upload).not.toHaveBeenCalled();
  });

  it('asks for one more target when the storage no longer takes the first', async () => {
    const again = chains({ answers: [UPLOAD, 'ended', { ...UPLOAD, fileId: 'file-2' }, 'uploaded', { id: 'file-2' }] });
    expect((await again.one.attachFile(file).resolve()).unwrap()).toEqual({ id: 'file-2' });

    const ended = chains({ answers: [UPLOAD, 'ended', UPLOAD, 'ended'] });
    const error = (await ended.one.attachFile(file).resolve()).unwrapErr();
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toBe('The file "invoice.pdf" could not be uploaded, because the storage did not take it. It is not on the case.');
    expect(ended.cases.onCase).toHaveBeenCalledTimes(2);
  });
});
