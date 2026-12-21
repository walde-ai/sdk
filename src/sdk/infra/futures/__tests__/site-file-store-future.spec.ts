import * as fs from 'fs';
import * as http from 'http';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { none, some } from '@/std';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { WaldeFile } from '@/sdk/domain/entities/file';
import type { ListSiteFilesRepoInput, SiteFilesRepository } from '@/sdk/domain/ports/out/site-files-repository';
import { NodeSiteFileTransfer } from '@/sdk/infra/adapters/files/node-site-file-transfer';
import { multipartBoundaryOf, readMultipartForm } from '@/sdk/infra/dev/local-multipart-form';
import { SiteFileStoreFuture } from '../site-file-store-future';

interface Received {
  readonly method: string;
  readonly headers: http.IncomingHttpHeaders;
  readonly body: Buffer;
}

let root: string;
let server: http.Server;
let origin: string;
const received: Received[] = [];
let answer: { status: number; body: string } = { status: 204, body: '' };

beforeEach(async () => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-site-files-'));
  received.length = 0;
  answer = { status: 204, body: '' };
  server = http.createServer((request, response) => {
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      received.push({ method: request.method ?? '', headers: request.headers, body: Buffer.concat(chunks) });
      if (request.method === 'GET') {
        response.statusCode = 200;
        response.end('downloaded bytes');
        return;
      }
      response.statusCode = answer.status;
      response.end(answer.body);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  origin = `http://127.0.0.1:${address.port}`;
});

afterEach(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()));
  fs.rmSync(root, { recursive: true, force: true });
});

const STORED: WaldeFile = { path: 'acme/a.pdf', size: 11, contentType: 'application/pdf', modifiedAt: '2026-12-18T10:00:00.000Z' };

function repository(calls: unknown[]): SiteFilesRepository {
  return {
    list: async () => [],
    listFiles: async (input: ListSiteFilesRepoInput) => { calls.push(['listFiles', input]); return { items: [], nextCursor: '' }; },
    get: async (input) => { calls.push(['get', input]); return input.path === STORED.path ? some(STORED) : none(); },
    delete: async (input) => { calls.push(['delete', input]); },
    uploadTarget: async (input) => {
      calls.push(['uploadTarget', input]);
      return { path: input.path, method: 'POST', url: `${origin}/upload`, fields: { key: `private/contracts/${input.path}`, 'Content-Type': input.contentType, Policy: 'p' }, expiresAt: '2026-12-18T10:10:00.000Z' };
    },
    downloadTarget: async (input) => { calls.push(['downloadTarget', input]); return { path: input.path, url: `${origin}/download`, expiresAt: '2026-12-18T10:05:00.000Z' }; },
  };
}

function store(calls: unknown[], transfer: NodeSiteFileTransfer | null = new NodeSiteFileTransfer()): SiteFileStoreFuture {
  return new SiteFileStoreFuture({ repository: repository(calls), transfer, siteId: 'site-1', storeName: 'contracts' });
}

describe("admin.site({ id }).files().store({ name: 'contracts' })", () => {
  it('lists a prefix with limit and cursor, gets, and deletes through the repository', async () => {
    const calls: unknown[] = [];
    const contracts = store(calls);
    (await contracts.list({ prefix: 'acme/' }).limit(100).cursor('c1').resolve()).unwrap();
    (await contracts.list({ prefix: '' }).resolve()).unwrap();
    const got = (await contracts.get({ path: 'acme/a.pdf' }).resolve()).unwrap();
    expect(got.isSome() && got.value).toEqual(STORED);
    (await contracts.delete({ path: 'acme/a.pdf' }).resolve()).unwrap();
    expect(calls).toEqual([
      ['listFiles', { siteId: 'site-1', storeName: 'contracts', prefix: 'acme/', limit: 100, cursor: 'c1' }],
      ['listFiles', { siteId: 'site-1', storeName: 'contracts', prefix: '', limit: 1000, cursor: '' }],
      ['get', { siteId: 'site-1', storeName: 'contracts', path: 'acme/a.pdf' }],
      ['delete', { siteId: 'site-1', storeName: 'contracts', path: 'acme/a.pdf' }],
    ]);
  });

  it('throws WaldeValidationError before any request for a path, prefix, limit or content type that breaks the rules', () => {
    const calls: unknown[] = [];
    const contracts = store(calls);
    expect(() => contracts.get({ path: '../a.pdf' })).toThrow(WaldeValidationError);
    expect(() => contracts.delete({ path: '' })).toThrow(WaldeValidationError);
    expect(() => contracts.list({ prefix: 'a//' })).toThrow(WaldeValidationError);
    expect(() => contracts.list({ prefix: '' }).limit(1001)).toThrow(WaldeValidationError);
    expect(() => contracts.put({ path: 'a.pdf', file: './a.pdf', contentType: 'pdf' })).toThrow(WaldeValidationError);
    expect(calls).toHaveLength(0);
  });

  it('puts a file from disk as a multipart POST of known length, never chunked, the fields first and the file last', async () => {
    const filePath = path.join(root, 'contract.pdf');
    fs.writeFileSync(filePath, 'hello bytes');
    const calls: unknown[] = [];
    const stored = (await store(calls).put({ path: 'acme/a.pdf', file: filePath, contentType: 'application/pdf' }).resolve()).unwrap();
    expect(stored).toEqual(STORED);
    expect(calls[0]).toEqual(['uploadTarget', { siteId: 'site-1', storeName: 'contracts', path: 'acme/a.pdf', contentType: 'application/pdf' }]);
    expect(received).toHaveLength(1);
    const { headers, body } = received[0];
    expect(headers['transfer-encoding']).toBeUndefined();
    expect(Number(headers['content-length'])).toBe(body.byteLength);
    const form = readMultipartForm(body, multipartBoundaryOf(headers['content-type']) ?? '');
    expect([...(form?.fields.keys() ?? [])]).toEqual(['key', 'Content-Type', 'Policy']);
    expect(form?.file?.bytes.toString()).toBe('hello bytes');
  });

  it('resolves a storage refusal of the upload to its sentence', async () => {
    const filePath = path.join(root, 'contract.pdf');
    fs.writeFileSync(filePath, 'hello bytes');
    answer = { status: 400, body: '<Error><Code>EntityTooLarge</Code><Message>Your proposed upload exceeds the maximum allowed size</Message></Error>' };
    const refused = (await store([]).put({ path: 'acme/a.pdf', file: filePath, contentType: 'application/pdf' }).resolve()).unwrapErr();
    expect(refused).toContain('The upload of "acme/a.pdf" was refused');
    expect(refused).toContain('EntityTooLarge');
  });

  it('answers a download target, and streams the file to destPath on the node client', async () => {
    const calls: unknown[] = [];
    const target = (await store(calls).download({ path: 'acme/a.pdf' }).resolve()).unwrap();
    expect(target.url).toBe(`${origin}/download`);
    const destPath = path.join(root, 'out.pdf');
    const written = (await store(calls).download({ path: 'acme/a.pdf', destPath }).resolve()).unwrap();
    expect(written).toEqual({ path: 'acme/a.pdf', destPath });
    expect(fs.readFileSync(destPath, 'utf8')).toBe('downloaded bytes');
  });

  it('answers the not-supported sentence for a put or a download to a path on the browser client', async () => {
    const browserStore = store([], null);
    const sentence = 'File transfer from or to a path is not supported in browser contexts. Use the Node admin client.';
    expect((await browserStore.put({ path: 'a.pdf', file: './a.pdf', contentType: 'application/pdf' }).resolve()).unwrapErr()).toBe(sentence);
    expect((await browserStore.download({ path: 'a.pdf', destPath: './a.pdf' }).resolve()).unwrapErr()).toBe(sentence);
    expect((await browserStore.download({ path: 'acme/a.pdf' }).resolve()).isOk()).toBe(true);
  });
});
