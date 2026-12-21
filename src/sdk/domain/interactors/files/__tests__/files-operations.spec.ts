import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { err } from '@/std';
import {
  WaldeConfigurationError,
  WaldeFilesAccessError,
  WaldeFilesEngineError,
  WaldeFilesError,
  WaldeValidationError,
} from '@/sdk/domain/errors';
import { WaldeFiles } from '@/sdk/domain/entities/files';
import { FilesDefinitionReader } from '@/sdk/domain/entities/files-definition-reader';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { IFilesTargetSigner } from '@/sdk/domain/ports/out/files-target-signer';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import type { IStoreEngineFactory } from '@/sdk/domain/ports/out/store-engine';
import { LocalFilesEngineFactory } from '@/sdk/infra/dev/local-files-engine-factory';
import { LocalFilesTargetSigner } from '@/sdk/infra/dev/local-files-target-signer';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';

/**
 * The file store data plane end to end on the local engine of `walde dev`,
 * over a real temporary directory: the guard, the store's own rules, and
 * every operation of `this.cloud().files(Store)`.
 */

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-files-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

class ContractScans extends WaldeFiles {
  static readonly accept = ['application/pdf', 'image/*'];
  static readonly maxSizeBytes = 16;
}

class Avatars extends WaldeFiles {}

class Undeclared extends WaldeFiles {}

const NOW = new Date('2026-12-18T10:00:00.750Z');
const KEY = Buffer.alloc(32, 7);

interface LoggedLine {
  readonly level: string;
  readonly message: string;
  readonly fields?: Readonly<Record<string, unknown>>;
}

function recordingLogger(lines: LoggedLine[]): ITaskLogger {
  const record = (level: string) => (message: string, fields?: Readonly<Record<string, unknown>>): void => {
    lines.push({ level, message, fields });
  };
  return { debug: record('debug'), info: record('info'), warn: record('warn'), error: record('error') };
}

function noStores(): IStoreEngineFactory {
  throw new Error('no stores in this test');
}

function noUserPools(): IUserPoolAdminEngineFactory {
  throw new Error('no user pools in this test');
}

function cloudOf(permissions: unknown[], signer?: IFilesTargetSigner): WaldeHandlerCloud {
  const reader = new FilesDefinitionReader();
  const engineFactory = new LocalFilesEngineFactory({
    root,
    definitions: [reader.fromClass(ContractScans), reader.fromClass(Avatars)],
    now: () => NOW,
  });
  const localSigner = signer ?? new LocalFilesTargetSigner({ origin: 'http://localhost:3000', key: KEY, now: () => NOW });
  const lines: LoggedLine[] = [];
  return new WaldeHandlerCloud({
    grants: WaldeGrantSet.fromPermissions(permissions, 'ScanDesk'),
    storeEngineFactory: noStores,
    userPoolAdminEngineFactory: noUserPools,
    filesEngineFactory: () => engineFactory,
    filesTargetSigner: () => localSigner,
    logger: () => recordingLogger(lines),
  });
}

describe('this.cloud().files(Store)', () => {
  it('puts a file, gets its metadata, reads its bytes, lists it and deletes it', async () => {
    const scans = cloudOf([ContractScans.grant().read().write()]).files(ContractScans);

    const put = (await scans.put('tenants/acme/a.pdf', { body: 'hello', contentType: 'application/pdf' }).resolve()).unwrap();
    expect(put).toEqual({ path: 'tenants/acme/a.pdf', size: 5, contentType: 'application/pdf', modifiedAt: '2026-12-18T10:00:00.000Z' });

    const got = (await scans.get('tenants/acme/a.pdf').resolve()).unwrap();
    expect(got.isSome() && got.value).toEqual(put);

    const read = (await scans.read('tenants/acme/a.pdf', { maxBytes: 5 }).resolve()).unwrap();
    expect(read.isSome() && new TextDecoder().decode(read.value.body)).toBe('hello');
    expect(read.isSome() && read.value.contentType).toBe('application/pdf');

    const page = (await scans.list('tenants/').resolve()).unwrap();
    expect(page).toEqual({ items: [{ path: 'tenants/acme/a.pdf', size: 5, modifiedAt: '2026-12-18T10:00:00.000Z' }], nextCursor: '' });

    expect((await scans.delete('tenants/acme/a.pdf').resolve()).isOk()).toBe(true);
    expect((await scans.get('tenants/acme/a.pdf').resolve()).unwrap().isNone()).toBe(true);
    expect((await scans.read('tenants/acme/a.pdf', { maxBytes: 5 }).resolve()).unwrap().isNone()).toBe(true);
    expect((await scans.delete('tenants/acme/a.pdf').resolve()).isOk()).toBe(true);
  });

  it('pages a listing with limit and cursor in key order', async () => {
    const scans = cloudOf([ContractScans.grant().read().write()]).files(ContractScans);
    for (const name of ['c.pdf', 'a.pdf', 'b.pdf']) {
      (await scans.put(name, { body: 'x', contentType: 'application/pdf' }).resolve()).unwrap();
    }
    const first = (await scans.list('').limit(2).resolve()).unwrap();
    expect(first.items.map((item) => item.path)).toEqual(['a.pdf', 'b.pdf']);
    expect(first.nextCursor).not.toBe('');
    const second = (await scans.list('').limit(2).cursor(first.nextCursor).resolve()).unwrap();
    expect(second.items.map((item) => item.path)).toEqual(['c.pdf']);
    expect(second.nextCursor).toBe('');
  });

  it('refuses a content type outside accept and a body over maxSizeBytes', async () => {
    const scans = cloudOf([ContractScans.grant().write()]).files(ContractScans);
    const refusedType = (await scans.put('a.txt', { body: 'x', contentType: 'text/plain' }).resolve()).unwrapErr();
    expect(refusedType).toBeInstanceOf(WaldeFilesError);
    expect((refusedType as WaldeFilesError).reason).toBe('content-type-refused');
    const tooLarge = (await scans.put('a.png', { body: 'x'.repeat(17), contentType: 'image/png' }).resolve()).unwrapErr();
    expect((tooLarge as WaldeFilesError).reason).toBe('too-large');
    expect((await scans.put('a.png', { body: new Uint8Array(16), contentType: 'IMAGE/PNG' }).resolve()).isOk()).toBe(true);
  });

  it('answers too-large on a read over maxBytes, naming downloadTarget', async () => {
    const scans = cloudOf([ContractScans.grant().read().write()]).files(ContractScans);
    (await scans.put('a.pdf', { body: 'hello', contentType: 'application/pdf' }).resolve()).unwrap();
    const refused = (await scans.read('a.pdf', { maxBytes: 4 }).resolve()).unwrapErr();
    expect((refused as WaldeFilesError).reason).toBe('too-large');
    expect(refused.message).toContain('downloadTarget');
  });

  it('refuses an operation the grants do not cover, naming the grant to add', async () => {
    const scans = cloudOf([ContractScans.grant().write()]).files(ContractScans);
    const refused = (await scans.get('a.pdf').resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesAccessError);
    expect(refused.message).toBe('The Cloud API handler ScanDesk does not grant read on the file store "contract-scans". Add ContractScans.grant().read() to its readonly permissions.');
    const ungranted = (await cloudOf([ContractScans.grant().read()]).files(Avatars).list('').resolve()).unwrapErr();
    expect(ungranted).toBeInstanceOf(WaldeFilesAccessError);
  });

  it('refuses a store the files directory does not define with a configuration error', async () => {
    const refused = (await cloudOf([Undeclared.grant().read()]).files(Undeclared).get('a.pdf').resolve()).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeConfigurationError);
  });

  it('throws on the spot for a path, a body, a content type, a maxBytes or a limit that breaks the rules', () => {
    const scans = cloudOf([ContractScans.grant().read().write()]).files(ContractScans);
    expect(() => scans.get('../a.pdf')).toThrow(WaldeValidationError);
    expect(() => scans.put('a.pdf', { body: 42 as unknown as string, contentType: 'application/pdf' })).toThrow(WaldeValidationError);
    expect(() => scans.put('a.pdf', { body: 'x', contentType: 'pdf' })).toThrow(WaldeValidationError);
    expect(() => scans.read('a.pdf', { maxBytes: 0 })).toThrow(WaldeValidationError);
    expect(() => scans.list('').limit(1001)).toThrow(WaldeValidationError);
    expect(() => cloudOf([]).files(class Plain {} as unknown as typeof ContractScans)).toThrow(WaldeConfigurationError);
  });

  it('mints a download target of five minutes for a stored file', async () => {
    const scans = cloudOf([ContractScans.grant().read().write()]).files(ContractScans);
    (await scans.put('tenants/a.pdf', { body: 'x', contentType: 'application/pdf' }).resolve()).unwrap();
    const target = (await scans.downloadTarget('tenants/a.pdf').resolve()).unwrap();
    expect(target.path).toBe('tenants/a.pdf');
    expect(target.expiresAt).toBe('2026-12-18T10:05:00.000Z');
    expect(target.url.startsWith('http://localhost:3000/_walde/files/contract-scans/tenants/a.pdf?waldeExpires=')).toBe(true);
  });

  it('refuses a download target for a missing file with file-not-found, and a signer failure as it comes', async () => {
    const scans = cloudOf([ContractScans.grant().read()]).files(ContractScans);
    const missing = (await scans.downloadTarget('a.pdf').resolve()).unwrapErr();
    expect((missing as WaldeFilesError).reason).toBe('file-not-found');
    expect(missing.message).toBe('No file at "a.pdf" in the file store "contract-scans".');

    const failing: IFilesTargetSigner = {
      sign: async () => err(new WaldeFilesEngineError('signing failed', new Error('boom'))),
      uploadTarget: async () => err(new WaldeFilesEngineError('signing failed', new Error('boom'))),
    };
    const writer = cloudOf([ContractScans.grant().read().write()], failing).files(ContractScans);
    (await writer.put('a.pdf', { body: 'x', contentType: 'application/pdf' }).resolve()).unwrap();
    expect((await writer.downloadTarget('a.pdf').resolve()).unwrapErr()).toBeInstanceOf(WaldeFilesEngineError);
  });
});
