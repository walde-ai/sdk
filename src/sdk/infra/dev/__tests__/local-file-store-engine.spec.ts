import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeStoreEngineError, WaldeValidationError } from '@/sdk/domain/errors';
import { STORE_DOCUMENT_MAX_BYTES, STORE_PAGE_MAX_BYTES } from '@/sdk/domain/entities/store-definition';
import { StoreDefinitionReader } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeStore } from '@/sdk/domain/entities/store';
import {
  LOCAL_STORE_FILE_NAME_MAX_LENGTH,
  LocalFileStoreEngine,
  decodeLocalStoreKey,
  encodeLocalStoreKey,
  isTruncatedLocalStoreFileName,
} from '../local-file-store-engine';
import { LocalFileStoreEngineFactory } from '../local-file-store-engine-factory';

/**
 * The local engine of `walde dev`, over a real temporary directory: one
 * file per document with the key encoded in its name, the behaviors the four
 * operations depend on, and the page rules.
 */

let root: string;

function engine(): LocalFileStoreEngine {
  return new LocalFileStoreEngine({ directory: path.join(root, 'leads'), partitionKey: 'email' });
}

function sha256Hex(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex');
}

function files(): string[] {
  return fs.readdirSync(path.join(root, 'leads')).sort();
}

describe('the key-to-file-name encoding', () => {
  it('keeps letters, digits, dash, underscore and dot, and percent-encodes every other UTF-8 byte in lowercase hex', () => {
    expect(encodeLocalStoreKey('ada@example.com')).toBe('ada%40example.com');
    expect(encodeLocalStoreKey('v1.2_beta-x')).toBe('v1.2_beta-x');
    expect(encodeLocalStoreKey('a/b')).toBe('a%2fb');
    expect(encodeLocalStoreKey('a\\b')).toBe('a%5cb');
    expect(encodeLocalStoreKey('a b')).toBe('a%20b');
    expect(encodeLocalStoreKey('caf\u00e9')).toBe('caf%c3%a9');
    expect(encodeLocalStoreKey('\u65e5\u672c')).toBe('%e6%97%a5%e6%9c%ac');
    expect(encodeLocalStoreKey('a~b')).toBe('a%7eb');
  });

  it('encodes the names . and .. in full', () => {
    expect(encodeLocalStoreKey('.')).toBe('%2e');
    expect(encodeLocalStoreKey('..')).toBe('%2e%2e');
  });

  it('cuts a name longer than 180 characters after 120 and completes it with a tilde and 32 hex characters of the SHA-256 of the full encoded key', () => {
    const long = `${'a'.repeat(200)}\u00e9`;
    const encoded = encodeLocalStoreKey(long);
    const full = `${'a'.repeat(200)}%c3%a9`;

    expect(encoded).toBe(`${'a'.repeat(120)}~${sha256Hex(full).slice(0, 32)}`);
    expect(encoded).toHaveLength(153);
    expect(isTruncatedLocalStoreFileName(encoded)).toBe(true);
    // Two keys sharing their first 120 encoded characters still differ.
    const other = encodeLocalStoreKey(`${'a'.repeat(200)}\u00e8`);
    expect(other.slice(0, 121)).toBe(encoded.slice(0, 121));
    expect(other).not.toBe(encoded);
  });

  it('leaves a name of exactly 180 characters alone and never emits a tilde in an untruncated name', () => {
    const atLimit = encodeLocalStoreKey('b'.repeat(180));
    expect(atLimit).toHaveLength(LOCAL_STORE_FILE_NAME_MAX_LENGTH);
    expect(isTruncatedLocalStoreFileName(atLimit)).toBe(false);
    expect(encodeLocalStoreKey('c'.repeat(181))).toMatch(/^.{120}~[0-9a-f]{32}$/);
    for (const key of ['a~b', '~', '~~~', 'a'.repeat(119) + '~' + 'x']) {
      expect(encodeLocalStoreKey(key)).not.toContain('~');
    }
  });

  it('decodes a name back into its key', () => {
    for (const key of ['ada@example.com', 'a/b', 'caf\u00e9', '\u65e5\u672c\u8a9e', '.', '..', 'plain', 'a%20b']) {
      expect(decodeLocalStoreKey(encodeLocalStoreKey(key)), key).toBe(key);
    }
  });
});

describe('LocalFileStoreEngine', () => {
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-store-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes one JSON file per document, named after the encoded key, and leaves no temporary file behind', async () => {
    const local = engine();
    expect((await local.put({ name: 'email', value: 'ada@example.com' }, { email: 'ada@example.com', firstName: 'Ada' })).isOk()).toBe(true);
    expect((await local.put({ name: 'email', value: 'grace@example.com' }, { email: 'grace@example.com', firstName: 'Grace' })).isOk()).toBe(true);

    expect(files()).toEqual(['ada%40example.com.json', 'grace%40example.com.json']);
    expect(JSON.parse(fs.readFileSync(path.join(root, 'leads/ada%40example.com.json'), 'utf8'))).toEqual({ email: 'ada@example.com', firstName: 'Ada' });
  });

  it('creates its directory on the first write and answers nothing from a store that has none', async () => {
    const local = engine();
    expect((await local.get({ name: 'email', value: 'x' })).unwrap().isNone()).toBe(true);
    expect((await local.scan({})).unwrap()).toEqual({ items: [], nextCursor: '' });
    expect((await local.delete({ name: 'email', value: 'x' })).isOk()).toBe(true);
    expect(fs.existsSync(path.join(root, 'leads'))).toBe(false);

    await local.put({ name: 'email', value: 'x' }, { email: 'x' });
    expect(fs.existsSync(path.join(root, 'leads/x.json'))).toBe(true);
  });

  it('replaces the document that carries the same key', async () => {
    const local = engine();
    await local.put({ name: 'email', value: 'a' }, { email: 'a', title: 'first' });
    await local.put({ name: 'email', value: 'a' }, { email: 'a', title: 'second' });

    expect(files()).toEqual(['a.json']);
    expect((await local.get({ name: 'email', value: 'a' })).unwrap().value).toEqual({ email: 'a', title: 'second' });
  });

  it('deletes idempotently: a missing key succeeds, a present one goes', async () => {
    const local = engine();
    expect((await local.delete({ name: 'email', value: 'a' })).isOk()).toBe(true);
    await local.put({ name: 'email', value: 'a' }, { email: 'a' });
    expect((await local.delete({ name: 'email', value: 'a' })).isOk()).toBe(true);
    expect((await local.delete({ name: 'email', value: 'a' })).isOk()).toBe(true);
    expect(files()).toEqual([]);
  });

  it('keeps the JSON shape: empty strings stay, undefined values are dropped, nested values round-trip', async () => {
    const local = engine();
    await local.put({ name: 'email', value: 'a' }, { email: 'a', note: '', gone: undefined, nested: { list: [1, true, null], deep: { x: 'y' } }, n: 0 });

    expect((await local.get({ name: 'email', value: 'a' })).unwrap().value).toEqual({ email: 'a', note: '', nested: { list: [1, true, null], deep: { x: 'y' } }, n: 0 });
  });

  it('refuses a document larger than 400 KB, the UTF-8 size of its JSON, and accepts one of exactly that size', async () => {
    const local = engine();
    // `{"email":"a","blob":""}` is 23 bytes; the blob fills the rest.
    const atLimit = { email: 'a', blob: 'x'.repeat(STORE_DOCUMENT_MAX_BYTES - 23) };
    expect((await local.put({ name: 'email', value: 'a' }, atLimit)).isOk()).toBe(true);

    const tooLarge = { email: 'b', blob: 'x'.repeat(STORE_DOCUMENT_MAX_BYTES - 23 + 1) };
    const refused = (await local.put({ name: 'email', value: 'b' }, tooLarge)).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeValidationError);
    expect(refused.message).toContain('"b"');
    expect(fs.existsSync(path.join(root, 'leads/b.json'))).toBe(false);

    const multibyte = { email: 'c', blob: '\u00e9'.repeat(STORE_DOCUMENT_MAX_BYTES / 2) };
    expect((await local.put({ name: 'email', value: 'c' }, multibyte)).isErr()).toBe(true);
  });

  it('answers none for a missing key and the attributes for a present one, including a truncated file name', async () => {
    const local = engine();
    const longKey = `${'a'.repeat(200)}\u00e9`;
    await local.put({ name: 'email', value: longKey }, { email: longKey, ok: true });

    expect(files()).toEqual([`${encodeLocalStoreKey(longKey)}.json`]);
    expect((await local.get({ name: 'email', value: longKey })).unwrap().value).toEqual({ email: longKey, ok: true });
    expect((await local.get({ name: 'email', value: 'nobody' })).unwrap().isNone()).toBe(true);
  });

  it('stops a page at the limit and resumes after it with the cursor, in name order', async () => {
    const local = engine();
    for (const id of ['03', '01', '02', '04', '05']) {
      await local.put({ name: 'email', value: id }, { email: id, n: Number(id) });
    }

    const first = (await local.scan({ limit: 2 })).unwrap();
    expect(first.items.map((item) => item.email)).toEqual(['01', '02']);
    expect(first.nextCursor).not.toBe('');
    expect(first.nextCursor).not.toContain('02');

    const second = (await local.scan({ limit: 2, cursor: first.nextCursor })).unwrap();
    expect(second.items.map((item) => item.email)).toEqual(['03', '04']);
    expect(second.nextCursor).not.toBe('');

    const third = (await local.scan({ limit: 2, cursor: second.nextCursor })).unwrap();
    expect(third).toEqual({ items: [{ email: '05', n: 5 }], nextCursor: '' });
  });

  it('answers the empty cursor on a last page and on a page that ends exactly at the limit', async () => {
    const local = engine();
    await local.put({ name: 'email', value: 'a' }, { email: 'a' });
    await local.put({ name: 'email', value: 'b' }, { email: 'b' });
    expect((await local.scan({ limit: 2 })).unwrap()).toEqual({ items: [{ email: 'a' }, { email: 'b' }], nextCursor: '' });
    expect((await local.scan({})).unwrap()).toEqual({ items: [{ email: 'a' }, { email: 'b' }], nextCursor: '' });
    expect((await local.scan({ cursor: (await local.scan({ limit: 1 })).unwrap().nextCursor })).unwrap()).toEqual({ items: [{ email: 'b' }], nextCursor: '' });
  });

  it('resumes after the last key of the page even when that document left between the pages', async () => {
    const local = engine();
    for (const id of ['a', 'b', 'c', 'd']) {
      await local.put({ name: 'email', value: id }, { email: id });
    }
    const first = (await local.scan({ limit: 2 })).unwrap();
    await local.delete({ name: 'email', value: 'b' });

    const second = (await local.scan({ limit: 2, cursor: first.nextCursor })).unwrap();
    expect(second.items.map((item) => item.email)).toEqual(['c', 'd']);
  });

  it('stops a page when its items reach 1 MB, keeping the item that reaches it', async () => {
    const local = engine();
    // Four documents of about 350 KB each: the third crosses 1 MB.
    const blob = 'x'.repeat(350 * 1024);
    for (const id of ['1', '2', '3', '4']) {
      await local.put({ name: 'email', value: id }, { email: id, blob });
    }

    const first = (await local.scan({})).unwrap();
    expect(first.items).toHaveLength(3);
    expect(first.items.reduce((sum, item) => sum + Buffer.byteLength(JSON.stringify(item), 'utf8'), 0)).toBeGreaterThanOrEqual(STORE_PAGE_MAX_BYTES);
    expect(first.nextCursor).not.toBe('');

    const second = (await local.scan({ cursor: first.nextCursor })).unwrap();
    expect(second.items.map((item) => item.email)).toEqual(['4']);
    expect(second.nextCursor).toBe('');
  });

  it('reads items in name order, which is the order a handler must never rely on', async () => {
    const local = engine();
    for (const id of ['z', 'a', 'm']) {
      await local.put({ name: 'email', value: id }, { email: id });
    }
    expect((await local.scan({})).unwrap().items.map((item) => item.email)).toEqual(['a', 'm', 'z']);
  });

  it('maps an I/O failure to WaldeStoreEngineError with the error name and message', async () => {
    fs.mkdirSync(path.join(root, 'leads'), { recursive: true });
    fs.writeFileSync(path.join(root, 'leads/a.json'), '{ not json', 'utf8');
    const local = engine();

    const error = (await local.get({ name: 'email', value: 'a' })).unwrapErr();
    expect(error).toBeInstanceOf(WaldeStoreEngineError);
    expect(error.message).toMatch(/SyntaxError/);
    expect(error.message).toContain('"a"');
    expect((error as WaldeStoreEngineError).cause).toBeInstanceOf(SyntaxError);
    expect((error as WaldeStoreEngineError).details).toMatchObject({ operation: 'get', errorName: 'SyntaxError' });
  });
});

describe('LocalFileStoreEngineFactory', () => {
  let definitionsRoot: string;

  beforeEach(() => {
    definitionsRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-store-factory-'));
  });

  afterEach(() => {
    fs.rmSync(definitionsRoot, { recursive: true, force: true });
  });

  class LeadsStore extends WaldeStore {
    static readonly partitionKey = 'email';
  }

  it('builds one engine per store under the root, keyed by the store partition key', async () => {
    const definition = new StoreDefinitionReader().fromClass(LeadsStore);
    const factory = new LocalFileStoreEngineFactory({ root: definitionsRoot, definitions: [definition] });

    const first = (await factory.engineOf(definition)).unwrap();
    const second = (await factory.engineOf(definition)).unwrap();
    expect(first).toBe(second);

    await first.put({ name: 'email', value: 'ada@example.com' }, { email: 'ada@example.com' });
    expect(fs.existsSync(path.join(definitionsRoot, 'leads/ada%40example.com.json'))).toBe(true);
  });

  it('refuses a store the stores directory does not define with a configuration error naming it', async () => {
    class OrphanStore extends WaldeStore {}
    const definition = new StoreDefinitionReader().fromClass(OrphanStore);
    const factory = new LocalFileStoreEngineFactory({ root: definitionsRoot, definitions: [] });

    const error = (await factory.engineOf(definition)).unwrapErr();
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toContain('"orphan"');
    expect(error.message).toContain('dev/cloud/src/stores/orphan.ts');
  });
});
