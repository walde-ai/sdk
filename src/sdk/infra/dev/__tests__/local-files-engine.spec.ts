import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeFilesEngineError } from '@/sdk/domain/errors';
import { LocalFilesEngine } from '../local-files-engine';
import { LocalFilesTargetSigner } from '../local-files-target-signer';

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-files-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

const NOW = new Date('2026-12-18T10:00:00.750Z');
const LOCATION = { store: 'contract-scans', prefix: 'private/contract-scans/', path: 'tenants/a.pdf' };

function engine(): LocalFilesEngine {
  return new LocalFilesEngine({ root, now: () => NOW });
}

describe('LocalFilesEngine', () => {
  it('writes the bytes at <root>/<store>/<path> and the metadata in a sidecar, leaving no partial file', async () => {
    (await engine().put({ ...LOCATION, body: new TextEncoder().encode('hello'), contentType: 'application/pdf' })).unwrap();
    const directory = path.join(root, 'contract-scans/tenants');
    expect(fs.readdirSync(directory).sort()).toEqual(['a.pdf', 'a.pdf.metadata']);
    expect(JSON.parse(fs.readFileSync(path.join(directory, 'a.pdf.metadata'), 'utf8'))).toEqual({
      apiVersion: '2026-12-18',
      contentType: 'application/pdf',
      modifiedAt: '2026-12-18T10:00:00.000Z',
    });
  });

  it('replaces a file on a second write', async () => {
    (await engine().put({ ...LOCATION, body: new TextEncoder().encode('one'), contentType: 'application/pdf' })).unwrap();
    (await engine().put({ ...LOCATION, body: new TextEncoder().encode('second'), contentType: 'image/png' })).unwrap();
    const got = (await engine().get(LOCATION)).unwrap();
    expect(got.isSome() && got.value).toEqual({ path: 'tenants/a.pdf', size: 6, contentType: 'image/png', modifiedAt: '2026-12-18T10:00:00.000Z' });
  });

  it('lists in UTF-8 byte order, skipping sidecars and partial writes, under the path prefix', async () => {
    for (const filePath of ['b/x.pdf', 'a.pdf', 'B.pdf', 'b/y.tmp']) {
      (await engine().put({ ...LOCATION, path: filePath, body: new Uint8Array(1), contentType: 'application/pdf' })).unwrap();
    }
    fs.writeFileSync(path.join(root, 'contract-scans', 'a.pdf.1.walde-partial'), 'x');
    const all = (await engine().list({ store: 'contract-scans', prefix: 'private/contract-scans/', pathPrefix: '', limit: 10, cursor: '' })).unwrap();
    expect(all.items.map((item) => item.path)).toEqual(['B.pdf', 'a.pdf', 'b/x.pdf', 'b/y.tmp']);
    const under = (await engine().list({ store: 'contract-scans', prefix: 'private/contract-scans/', pathPrefix: 'b/', limit: 10, cursor: '' })).unwrap();
    expect(under.items.map((item) => item.path)).toEqual(['b/x.pdf', 'b/y.tmp']);
  });

  it('lists an undefined directory as empty', async () => {
    expect((await engine().list({ store: 'none', prefix: 'private/none/', pathPrefix: '', limit: 10, cursor: '' })).unwrap()).toEqual({ items: [], nextCursor: '' });
  });

  it('answers an engine error for a damaged sidecar', async () => {
    (await engine().put({ ...LOCATION, body: new Uint8Array(1), contentType: 'application/pdf' })).unwrap();
    fs.writeFileSync(path.join(root, 'contract-scans/tenants/a.pdf.metadata'), '{"contentType":1}');
    expect((await engine().get(LOCATION)).unwrapErr()).toBeInstanceOf(WaldeFilesEngineError);
  });

  it('deletes a file and its sidecar, and a missing file is not an error', async () => {
    (await engine().put({ ...LOCATION, body: new Uint8Array(1), contentType: 'application/pdf' })).unwrap();
    expect((await engine().delete(LOCATION)).isOk()).toBe(true);
    expect(fs.readdirSync(path.join(root, 'contract-scans/tenants'))).toEqual([]);
    expect((await engine().delete(LOCATION)).isOk()).toBe(true);
  });
});

describe('LocalFilesTargetSigner', () => {
  const KEY = Buffer.alloc(32, 3);

  function parsed(url: string): { store: string; path: string; expires: string; token: string } {
    const address = new URL(url);
    const [store, ...segments] = address.pathname.slice('/_walde/files/'.length).split('/').map(decodeURIComponent);
    return { store, path: segments.join('/'), expires: address.searchParams.get('waldeExpires') ?? '', token: address.searchParams.get('waldeToken') ?? '' };
  }

  it('verifies the token it signed until the expiry, and nothing else', async () => {
    const clock = { at: NOW };
    const signer = new LocalFilesTargetSigner({ origin: 'http://localhost:3000', key: KEY, now: () => clock.at });
    const target = (await signer.sign({ ...LOCATION, logger: { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined } })).unwrap();
    const request = parsed(target.url);
    expect(request.store).toBe('contract-scans');
    expect(request.path).toBe('tenants/a.pdf');
    expect(signer.verify(request)).toBe(true);
    expect(signer.verify({ ...request, path: 'tenants/b.pdf' })).toBe(false);
    expect(signer.verify({ ...request, store: 'avatars' })).toBe(false);
    expect(signer.verify({ ...request, token: '0'.repeat(64) })).toBe(false);
    const other = new LocalFilesTargetSigner({ origin: 'http://localhost:3000', key: Buffer.alloc(32, 4), now: () => clock.at });
    expect(other.verify(request)).toBe(false);
    clock.at = new Date(NOW.getTime() + 300_000);
    expect(signer.verify(request)).toBe(false);
  });

  it('answers an upload target posted to the local route, whose token pins the store, path, expiry and content type', async () => {
    const clock = { at: NOW };
    const signer = new LocalFilesTargetSigner({ origin: 'http://localhost:3000', key: KEY, now: () => clock.at });
    const logger = { debug: () => undefined, info: () => undefined, warn: () => undefined, error: () => undefined };
    const target = (await signer.uploadTarget({ ...LOCATION, contentType: 'application/pdf', maxSizeBytes: 16, logger })).unwrap();
    expect(target.url).toBe('http://localhost:3000/_walde/files/contract-scans/tenants/a.pdf');
    expect(Object.keys(target.fields)).toEqual(['waldeExpires', 'waldeToken', 'waldeContentType']);
    expect(target.fields.waldeExpires).toBe(String(Math.floor(NOW.getTime() / 1000) + 600));
    expect(target.fields.waldeContentType).toBe('application/pdf');
    expect(target.expiresAt).toBe('2026-12-18T10:10:00.000Z');
    const request = {
      store: 'contract-scans',
      path: 'tenants/a.pdf',
      expires: target.fields.waldeExpires,
      token: target.fields.waldeToken,
      contentType: 'application/pdf',
    };
    expect(signer.verifyUpload(request)).toBe(true);
    expect(signer.verifyUpload({ ...request, contentType: 'image/png' })).toBe(false);
    expect(signer.verifyUpload({ ...request, path: 'tenants/b.pdf' })).toBe(false);
    expect(signer.verify({ store: request.store, path: request.path, expires: request.expires, token: request.token })).toBe(false);
    clock.at = new Date(NOW.getTime() + 600_000);
    expect(signer.verifyUpload(request)).toBe(false);
  });
});
