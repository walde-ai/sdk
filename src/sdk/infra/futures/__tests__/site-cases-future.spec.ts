import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { Result } from '@/std';
import { MockCredentialsProvider } from '@/sdk/dev/mock-credentials-provider';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import {
  WaldeAuthenticationError,
  WaldeCaseError,
  WaldeConfigurationError,
  WaldeNetworkError,
  WaldeUsageError,
  WaldeValidationError,
  WaldeWorkflowError,
} from '@/sdk/domain/errors';
import { WaldeAdminFactory } from '@/sdk/infra/factories/walde-admin-factory';
import type { WaldeAdminFactoryConfig } from '@/sdk/infra/factories/walde-admin-factory';
import { MakeWaldeAdmin } from '@/sdk/make-walde-admin-browser';
import { BrowserSiteFuture } from '../browser-site-future';
import type { CaseExecutionFuture } from '../case-execution-future';
import type { SiteCaseFuture } from '../site-case-future';
import type { SiteCasesFuture } from '../site-cases-future';

const RUN = '01JFW3Q8ZK9M2N4P6R8S0T1V3X';
const OTHER_RUN = '01JFW3Q8ZK9M2N4P6R8S0T1V3Y';
const ATTEMPT = `${RUN}.createOrder.1.0.2`;
const ANNA = { scope: 'walde', userId: 'u-anna' } as const;
const ORDERS = { kind: 'task', name: 'create-order', version: 7 } as const;
const ENDPOINT = 'https://api.example';

/** The part of a site's chain that both clients share. */
interface SiteWithCases {
  cases(): SiteCasesFuture;
  case(params: { reference: number } | { id: string }): SiteCaseFuture;
}

const credentialsProvider = new MockCredentialsProvider();

function nodeSite(): SiteWithCases {
  const config = { credentialsProvider, endpoint: ENDPOINT, wsEndpoint: 'wss://ws.example', clientId: 'client', region: 'eu-central-1' };
  return WaldeAdminFactory.createAdmin(config as unknown as WaldeAdminFactoryConfig).site({ id: 'site-1' });
}

function browserSite(): SiteWithCases {
  return MakeWaldeAdmin({
    credentialsProvider,
    endpoint: ENDPOINT,
    wsEndpoint: 'wss://ws.example',
    clientId: 'client',
    region: 'eu-central-1',
    userPoolId: 'eu-central-1_pool',
  }).site({ id: 'site-1' });
}

interface Request {
  readonly url: string;
  readonly body: unknown;
}

/** What `fetch` was asked, and what it answers: the platform's payload by operation, or a refusal. */
let requests: Request[];
let payloads: Record<string, unknown>;
let refusal: { readonly status: number; readonly error: string } | null;

beforeEach(() => {
  requests = [];
  payloads = {};
  refusal = null;
  vi.stubGlobal('fetch', async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const url = String(input);
    if (init?.body instanceof FormData) {
      requests.push({ url, body: init.body });
      return new Response(null, { status: 204 });
    }
    const body: { op: string } = JSON.parse(String(init?.body));
    requests.push({ url, body });
    const answer = refusal === null ? { payload: payloads[body.op], metadata: {} } : { payload: null, metadata: { error: refusal.error } };
    const status = refusal === null ? 200 : refusal.status;
    return new Response(JSON.stringify(answer), { status, headers: { 'content-type': 'application/json' } });
  });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

const ON_SITE = `${ENDPOINT}/v1/sites/site-1/cases/operations`;
const ON_CASE = `${ENDPOINT}/v1/sites/site-1/cases/1042/operations`;

type Resolvable = { resolve(): Promise<Result<unknown, unknown>> };

describe.each([['node', nodeSite], ['browser', browserSite]])('the chains on cases of the %s client', (_client, siteOf) => {
  const onCase = (): SiteCaseFuture => siteOf().case({ reference: 1042 });
  const run = (): CaseExecutionFuture => onCase().execution();
  const named = (): CaseExecutionFuture => onCase().execution({ id: OTHER_RUN });

  it.each<[string, () => Resolvable, string, object]>([
    ['list with nothing', () => siteOf().cases().list(), ON_SITE, { op: 'list' }],
    [
      'list with every filter',
      () => siteOf().cases().list({
        status: ['escalated', 'pending'], category: 'orders/', tags: { order: '7731' }, workflow: 'orders', assignee: 'me', requester: { external: 'anna@example.com' }, limit: 50, cursor: 'c1',
      }),
      ON_SITE,
      { op: 'list', status: ['escalated', 'pending'], category: 'orders/', tags: { order: '7731' }, workflow: 'orders', assignee: 'me', requester: { external: 'anna@example.com' }, limit: 50, cursor: 'c1' },
    ],
    ['get', () => onCase().get(), ON_CASE, { op: 'get' }],
    ['a case by its id', () => siteOf().case({ id: RUN }).get(), `${ENDPOINT}/v1/sites/site-1/cases/${RUN}/operations`, { op: 'get' }],
    ['events', () => onCase().events({ channel: 'worklog', order: 'newest', limit: 10, cursor: 'c1' }), ON_CASE, { op: 'events', channel: 'worklog', order: 'newest', limit: 10, cursor: 'c1' }],
    ['request', () => onCase().request(), ON_CASE, { op: 'request' }],
    ['request of a run', () => onCase().request({ executionId: RUN }), ON_CASE, { op: 'request', executionId: RUN }],
    ['openFile', () => onCase().openFile({ id: 'file-1' }), ON_CASE, { op: 'open-file', fileId: 'file-1' }],
    ['comment', () => onCase().comment({ text: 'Called', kind: 'decision' }), ON_CASE, { op: 'comment', text: 'Called', kind: 'decision' }],
    ['a comment without a kind', () => onCase().comment({ text: 'Called' }), ON_CASE, { op: 'comment', text: 'Called' }],
    ['retractComment', () => onCase().retractComment({ id: 'e-1', at: '2026-12-24T10:00:00.000Z' }), ON_CASE, { op: 'retract-comment', commentId: 'e-1', at: '2026-12-24T10:00:00.000Z' }],
    ['setTitle', () => onCase().setTitle('Damaged'), ON_CASE, { op: 'edit', changes: [{ kind: 'title', title: 'Damaged' }] }],
    ['setCategory', () => onCase().setCategory('complaints'), ON_CASE, { op: 'edit', changes: [{ kind: 'category', category: 'complaints' }] }],
    ['setTag', () => onCase().setTag('order', '7731'), ON_CASE, { op: 'edit', changes: [{ kind: 'set-tag', key: 'order', value: '7731' }] }],
    ['removeTag', () => onCase().removeTag('order'), ON_CASE, { op: 'edit', changes: [{ kind: 'remove-tag', key: 'order' }] }],
    ['edit', () => onCase().edit([{ kind: 'title', title: 'A' }, { kind: 'remove-tag', key: 'b' }]), ON_CASE, { op: 'edit', changes: [{ kind: 'title', title: 'A' }, { kind: 'remove-tag', key: 'b' }] }],
    ['take', () => onCase().take(), ON_CASE, { op: 'take' }],
    ['assign', () => onCase().assign({ user: ANNA }), ON_CASE, { op: 'assign', user: ANNA }],
    ['setStatus', () => onCase().setStatus({ status: 'pending', reason: 'Waits' }), ON_CASE, { op: 'set-status', status: 'pending', reason: 'Waits' }],
    ['resolveAs', () => onCase().resolveAs({ resolution: 'completed', note: 'Refunded' }), ON_CASE, { op: 'resolve', resolution: 'completed', note: 'Refunded' }],
    ['resolveAs for a run that was active', () => onCase().resolveAs({ resolution: 'completed', activeExecutionId: RUN }), ON_CASE, { op: 'resolve', resolution: 'completed', activeExecutionId: RUN }],
    ['resolveAs for a case without an active run', () => onCase().resolveAs({ resolution: 'completed', activeExecutionId: null }), ON_CASE, { op: 'resolve', resolution: 'completed', activeExecutionId: null }],
    ['reopen', () => onCase().reopen({ reason: 'Replied' }), ON_CASE, { op: 'reopen', reason: 'Replied' }],
    ['delete', () => onCase().delete(), ON_CASE, { op: 'delete' }],
    ['getLatestState', () => onCase().getLatestState(), ON_CASE, { op: 'latest-state' }],
    [
      'startExecution on a new case',
      () => siteOf().cases().startExecution({ workflow: 'triage', state: { message: 'Hi' }, intent: 'Damaged parcel', title: 'Parcel', requester: { external: 'anna@example.com' }, requestId: 'order-7' }),
      ON_SITE,
      { op: 'start-execution', workflow: 'triage', state: { message: 'Hi' }, intent: 'Damaged parcel', title: 'Parcel', requester: { external: 'anna@example.com' }, requestId: 'order-7' },
    ],
    ['deleteCustomer', () => siteOf().cases().deleteCustomer({ requester: { external: 'anna@example.com' } }), ON_SITE, { op: 'delete-customer', requester: { external: 'anna@example.com' } }],
    ['customerDeletion', () => siteOf().cases().customerDeletion({ id: RUN }), ON_SITE, { op: 'customer-deletion', id: RUN }],
    ['startExecution on a case', () => onCase().startExecution({ workflow: 'triage', state: {}, requestId: 'order-7' }), ON_CASE, { op: 'start-execution', workflow: 'triage', state: {}, requestId: 'order-7' }],
    ['pauseExecution', () => onCase().pauseExecution({ reason: 'The price list is wrong' }), ON_CASE, { op: 'pause', reason: 'The price list is wrong' }],
    ['pauseExecution of a run', () => onCase().pauseExecution({ executionId: RUN, reason: 'Wrong' }), ON_CASE, { op: 'pause', executionId: RUN, reason: 'Wrong' }],
    ['resumeExecution', () => onCase().resumeExecution(), ON_CASE, { op: 'resume' }],
    ['resumeExecution of a run', () => onCase().resumeExecution({ executionId: RUN }), ON_CASE, { op: 'resume', executionId: RUN }],
    ['cancelExecution', () => onCase().cancelExecution(), ON_CASE, { op: 'cancel' }],
    ['cancelExecution of a run', () => onCase().cancelExecution({ executionId: RUN }), ON_CASE, { op: 'cancel', executionId: RUN }],
    ['restoreExecution', () => onCase().restoreExecution({ attemptId: ATTEMPT }), ON_CASE, { op: 'restore', attemptId: ATTEMPT }],
    ['restoreExecution of a run as it was read', () => onCase().restoreExecution({ attemptId: ATTEMPT, latestSeq: 41 }), ON_CASE, { op: 'restore', attemptId: ATTEMPT, latestSeq: 41 }],
    ['moveExecution', () => onCase().moveExecution({ latestSeq: 12, resume: false }), ON_CASE, { op: 'move', latestSeq: 12, resume: false }],
    ['moveExecution of a run', () => onCase().moveExecution({ executionId: RUN, latestSeq: 12, resume: true }), ON_CASE, { op: 'move', executionId: RUN, latestSeq: 12, resume: true }],
    ['blocked', () => siteOf().cases().blocked({ version: ORDERS }), ON_SITE, { op: 'blocked', ...ORDERS }],
    ['blocked with a page', () => siteOf().cases().blocked({ version: ORDERS, limit: 5, cursor: 'c1' }), ON_SITE, { op: 'blocked', ...ORDERS, limit: 5, cursor: 'c1' }],
    ['releaseBlocked', () => siteOf().cases().releaseBlocked({ version: ORDERS, mode: 'move', cursor: 'c1' }), ON_SITE, { op: 'release-blocked', ...ORDERS, mode: 'move', cursor: 'c1' }],
    ['the latest run', () => run().get(), ON_CASE, { op: 'execution' }],
    ['a run by its id', () => named().get(), ON_CASE, { op: 'execution', executionId: OTHER_RUN }],
    ['the attempts of the latest run', () => run().attempts({ step: 'createOrder', limit: 5 }), ON_CASE, { op: 'attempts', step: 'createOrder', limit: 5 }],
    ['the connector calls of an attempt', () => run().connectorCalls({ attemptId: ATTEMPT, limit: 5 }), ON_CASE, { op: 'connector-calls', attemptId: ATTEMPT, limit: 5 }],
    ['one connector call', () => run().connectorCall({ runId: 'agent-run-1', callId: 'call-1' }), ON_CASE, { op: 'connector-call', runId: 'agent-run-1', callId: 'call-1' }],
    ['the transcript of an attempt', () => named().transcript({ attemptId: ATTEMPT, cursor: 'next' }), ON_CASE, { op: 'transcript', attemptId: ATTEMPT, cursor: 'next' }],
    ['the attempts of a run', () => named().attempts(), ON_CASE, { op: 'attempts', executionId: OTHER_RUN }],
    ['the transitions of a run', () => named().transitions({ cursor: 'c1' }), ON_CASE, { op: 'transitions', cursor: 'c1', executionId: OTHER_RUN }],
  ])('sends %s, and resolves to the answer', async (_name, chain, url, body) => {
    const answer = { some: 'answer' };
    payloads = { [(body as { op: string }).op]: answer };

    await expect(chain().resolve().then((result) => result.unwrap())).resolves.toEqual(answer);

    expect(requests).toEqual([{ url, body }]);
  });

  it('resolves categories, people, workflows, files and a payload to what they hold', async () => {
    const people = [{ user: ANNA, name: 'Anna' }];
    const workflows = [{ name: 'refund', state: 'retired' }, { name: 'triage', state: 'active' }];
    payloads = {
      categories: { paths: ['orders'] },
      people: { items: people },
      workflows: { items: workflows },
      files: { items: [{ id: 'file-1' }] },
      payload: { value: { total: 3 } },
    };

    expect((await siteOf().cases().categories().resolve()).unwrap()).toEqual(['orders']);
    expect((await siteOf().cases().people().resolve()).unwrap()).toEqual(people);
    expect((await siteOf().cases().workflows().resolve()).unwrap()).toEqual(workflows);
    expect((await onCase().files().resolve()).unwrap()).toEqual([{ id: 'file-1' }]);
    expect((await run().payload({ attemptId: ATTEMPT, part: 'output' }).resolve()).unwrap()).toEqual({ total: 3 });
  });

  it('looks an attempt up in its own run, also when the case has a newer one', async () => {
    payloads = { payload: { value: null } };

    await run().payload({ attemptId: ATTEMPT, part: 'input' }).resolve();
    await named().payload({ attemptId: `${OTHER_RUN}.createOrder.1.0.1`, part: 'input' }).resolve();
    await run().payload({ attemptId: 'something else', part: 'input' }).resolve();

    expect(requests.map(({ body }) => body)).toEqual([
      { op: 'payload', attemptId: ATTEMPT, part: 'input', executionId: RUN },
      { op: 'payload', attemptId: `${OTHER_RUN}.createOrder.1.0.1`, part: 'input', executionId: OTHER_RUN },
      { op: 'payload', attemptId: 'something else', part: 'input' },
    ]);
  });

  it('attaches a blob in three steps, with the file as the last field of the form', async () => {
    const target = { method: 'POST', url: 'https://storage.example/upload', fields: { key: 'k', policy: 'p' }, expiresAt: '2026-12-24T10:10:00.000Z' };
    payloads = { 'start-upload': { kind: 'upload', fileId: 'file-1', target }, 'attach-file': { id: 'file-1' } };

    const attached = await onCase().attachFile({ blob: new Blob(['hello']), name: 'invoice.pdf' }).resolve();

    expect(attached.unwrap()).toEqual({ id: 'file-1' });
    const [started, uploaded, attach] = requests;
    expect(started).toEqual({ url: ON_CASE, body: { op: 'start-upload', name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 5 } });
    expect(uploaded.url).toBe(target.url);
    expect([...(uploaded.body as FormData).keys()]).toEqual(['key', 'policy', 'file']);
    expect(attach).toEqual({ url: ON_CASE, body: { op: 'attach-file', fileId: 'file-1', name: 'invoice.pdf' } });
  });

  it('resolves a refusal to a WaldeCaseError and a missing permission to a WaldeAuthenticationError', async () => {
    refusal = { status: 409, error: 'case/already-taken: Anna has this case.' };
    const taken = (await onCase().take().resolve()).unwrapErr();
    expect(taken).toBeInstanceOf(WaldeCaseError);
    expect(taken).toMatchObject({ reason: 'already-taken', message: 'Anna has this case.' });

    refusal = { status: 403, error: 'case/not-your-comment: You can retract only your own comments.' };
    expect((await onCase().take().resolve()).unwrapErr()).toMatchObject({ reason: 'not-your-comment' });

    refusal = { status: 403, error: 'You do not have permission to perform home.case.take' };
    const forbidden = (await onCase().take().resolve()).unwrapErr();
    expect(forbidden).toBeInstanceOf(WaldeAuthenticationError);
    expect(forbidden.message).toBe('You do not have permission to perform home.case.take');
  });

  it('gives every start an id of its own, unless the caller names one', async () => {
    const start = siteOf().cases().startExecution({ workflow: 'triage', state: {} });
    await start.resolve();
    await start.resolve();
    await onCase().startExecution({ workflow: 'triage', state: {} }).resolve();

    const ids = requests.map(({ body }) => (body as { requestId: string }).requestId);
    expect(new Set(ids).size).toBe(3);
    for (const id of ids) {
      expect(id).toMatch(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/);
    }
  });

  it('resolves a refused start to a WaldeWorkflowError', async () => {
    refusal = { status: 429, error: 'workflow/too-many-starts: Try again in a minute.' };
    const refused = (await siteOf().cases().startExecution({ workflow: 'triage', state: {} }).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeWorkflowError);
    expect(refused).toMatchObject({ reason: 'too-many-starts', message: 'Try again in a minute.', issues: [] });
  });

  it('resolves a refused operation on a run to a WaldeWorkflowError, and asks once', async () => {
    refusal = { status: 409, error: 'workflow/busy: This run is changing right now. Try again.' };
    const refused = (await onCase().cancelExecution({ executionId: RUN }).resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeWorkflowError);
    expect(refused).toMatchObject({ reason: 'busy', message: 'This run is changing right now. Try again.', issues: [] });
    expect(requests).toHaveLength(1);
  });

  it('refuses a case without exactly one name before any request', () => {
    expect(() => siteOf().case({} as { id: string })).toThrow(WaldeValidationError);
    expect(() => siteOf().case({ id: RUN, reference: 1 })).toThrow(WaldeValidationError);
    expect(() => siteOf().case({ reference: 0 })).toThrow(WaldeValidationError);
    expect(requests).toEqual([]);
  });

  it('refuses to resolve a step that only navigates', async () => {
    await expect(siteOf().cases().resolve()).rejects.toThrow(WaldeUsageError);
    await expect(onCase().resolve()).rejects.toThrow(WaldeUsageError);
    await expect(run().resolve()).rejects.toThrow(WaldeUsageError);
  });
});

describe('attachFile by a path', () => {
  let root: string;
  let storage: http.Server;
  let received: number;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-case-files-'));
    fs.writeFileSync(path.join(root, 'invoice.pdf'), 'hello');
    received = 0;
    storage = http.createServer((request, response) => {
      request.resume();
      request.on('end', () => {
        received += 1;
        response.statusCode = 204;
        response.end();
      });
    });
    await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
    const { port } = storage.address() as AddressInfo;
    const target = { method: 'POST', url: `http://127.0.0.1:${port}/upload`, fields: { key: 'k' }, expiresAt: '2026-12-24T10:10:00.000Z' };
    payloads = { 'start-upload': { kind: 'upload', fileId: 'file-1', target }, 'attach-file': { id: 'file-1' } };
  });

  afterEach(async () => {
    if (storage.listening) {
      await new Promise<void>((resolve) => storage.close(() => resolve()));
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('uploads the file from the disk on the node client', async () => {
    const attached = await nodeSite().case({ reference: 1042 }).attachFile({ path: path.join(root, 'invoice.pdf') }).resolve();

    expect(attached.unwrap()).toEqual({ id: 'file-1' });
    expect(received).toBe(1);
    expect(requests.map(({ body }) => body)).toEqual([
      { op: 'start-upload', name: 'invoice.pdf', contentType: 'application/pdf', sizeBytes: 5 },
      { op: 'attach-file', fileId: 'file-1', name: 'invoice.pdf' },
    ]);
  });

  it('resolves to a WaldeNetworkError when the storage is not reached', async () => {
    await new Promise<void>((resolve) => storage.close(() => resolve()));

    const attached = await nodeSite().case({ reference: 1042 }).attachFile({ path: path.join(root, 'invoice.pdf') }).resolve();

    expect(attached.unwrapErr()).toBeInstanceOf(WaldeNetworkError);
    expect(attached.unwrapErr().message).toContain('The upload of "invoice.pdf" did not reach the storage');
  });

  it('is refused on the browser client', async () => {
    const refused = await browserSite().case({ reference: 1042 }).attachFile({ path: './invoice.pdf' }).resolve();

    expect(refused.unwrapErr()).toBeInstanceOf(WaldeUsageError);
    expect(requests).toEqual([]);
  });
});

describe('downloadFile', () => {
  const file = { id: 'file-1', name: '../../.npmrc' };

  it('saves the file at the path of the caller on the node client', async () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-case-files-'));
    const storage = http.createServer((_request, response) => response.end('hello'));
    await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
    try {
      const { port } = storage.address() as AddressInfo;
      payloads = { 'open-file': { file, target: { url: `http://127.0.0.1:${port}/file-1`, expiresAt: '2026-12-24T10:05:00.000Z' } } };
      const destPath = path.join(root, 'invoice.pdf');

      const saved = await nodeSite().case({ reference: 1042 }).downloadFile({ id: 'file-1', destPath }).resolve();

      expect(saved.unwrap()).toEqual({ file, destPath });
      expect(fs.readdirSync(root)).toEqual(['invoice.pdf']);
      expect(fs.readFileSync(destPath, 'utf8')).toBe('hello');
      expect(requests).toEqual([{ url: ON_CASE, body: { op: 'open-file', fileId: 'file-1' } }]);

      const again = await nodeSite().case({ reference: 1042 }).downloadFile({ id: 'file-1', destPath }).resolve();
      expect(again.unwrapErr()).toBeInstanceOf(WaldeValidationError);
      expect(again.unwrapErr().message).toBe(`${destPath} already exists.`);
    } finally {
      await new Promise<void>((resolve) => storage.close(() => resolve()));
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  it('is refused on the browser client', async () => {
    const refused = await browserSite().case({ reference: 1042 }).downloadFile({ id: 'file-1', destPath: './invoice.pdf' }).resolve();

    expect(refused.unwrapErr()).toBeInstanceOf(WaldeUsageError);
    expect(requests).toEqual([]);
  });
});

it('is refused by a browser site that was made without it', () => {
  const site = new BrowserSiteFuture({} as SiteRepository, 'site-1');
  expect(() => site.cases()).toThrow(WaldeConfigurationError);
  expect(() => site.case({ reference: 1 })).toThrow(WaldeConfigurationError);
});
