import { createHash, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

import { Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { WaldeStoreEngineError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreAttributes, StoreKey } from '@/sdk/domain/entities/store-definition';
import { STORE_DOCUMENT_MAX_BYTES, STORE_PAGE_MAX_BYTES } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine } from '@/sdk/domain/ports/out/store-engine';
import type { StoreEnginePage, StoreEngineScan } from '@/sdk/domain/ports/out/store-engine';

/**
 * The longest file name the local engine writes, and the two lengths a
 * longer one is cut to: the encoded key keeps its first 120 characters, then
 * a tilde and the first 32 hex characters of the SHA-256 of the full encoded
 * key.
 */
export const LOCAL_STORE_FILE_NAME_MAX_LENGTH = 180;
const LOCAL_STORE_FILE_NAME_KEEP_LENGTH = 120;
const LOCAL_STORE_FILE_NAME_HASH_LENGTH = 32;

const FILE_SUFFIX = '.json';
const TEMPORARY_FILE_SUFFIX = '.tmp';
const TRUNCATED_NAME_PATTERN = new RegExp(`^.{${LOCAL_STORE_FILE_NAME_KEEP_LENGTH}}~[0-9a-f]{${LOCAL_STORE_FILE_NAME_HASH_LENGTH}}$`);

/** The characters a key keeps as they are: letters, digits, dash, underscore and dot. */
const SAFE_KEY_CHARACTERS = /^[A-Za-z0-9._-]$/;

const encoder = new TextEncoder();
const decoder = new TextDecoder();

function utf8ByteLength(value: string): number {
  return encoder.encode(value).length;
}

function isMissing(error: unknown): boolean {
  return typeof error === 'object' && error !== null && (error as { code?: unknown }).code === 'ENOENT';
}

/**
 * The file name of one document: the key with every character outside
 * letters, digits, dash, underscore and dot replaced by a percent sign and
 * two lowercase hex digits of its UTF-8 bytes. The names `.` and `..` are
 * encoded in full, so no key ever names a directory. A result longer than
 * 180 characters is cut after 120 and completed with a tilde and the first
 * thirty-two hex characters of the SHA-256 of the full encoded key; the
 * tilde never appears in an untruncated name, because it is encoded.
 */
export function encodeLocalStoreKey(key: string): string {
  // The two names that would address a directory are encoded in full.
  if (key === '.' || key === '..') {
    return [...key].map(percentEncode).join('');
  }
  const encoded = [...key]
    .map((character): string => (SAFE_KEY_CHARACTERS.test(character) ? character : percentEncode(character)))
    .join('');
  if (encoded.length <= LOCAL_STORE_FILE_NAME_MAX_LENGTH) {
    return encoded;
  }
  const hash = createHash('sha256').update(encoded, 'utf8').digest('hex');
  return `${encoded.slice(0, LOCAL_STORE_FILE_NAME_KEEP_LENGTH)}~${hash.slice(0, LOCAL_STORE_FILE_NAME_HASH_LENGTH)}`;
}

function percentEncode(character: string): string {
  return encoder.encode(character).reduce((hex, byte) => `${hex}%${byte.toString(16).padStart(2, '0')}`, '');
}

/**
 * Whether a file name is a truncated one, whose key is recoverable only from
 * the document it holds.
 */
export function isTruncatedLocalStoreFileName(encodedKey: string): boolean {
  return TRUNCATED_NAME_PATTERN.test(encodedKey);
}

/**
 * The key a file name encodes, for a name that is not truncated.
 */
export function decodeLocalStoreKey(encodedKey: string): string {
  const bytes: number[] = [];
  for (let index = 0; index < encodedKey.length; index += 1) {
    if (encodedKey[index] === '%' && /^[0-9a-f]{2}$/i.test(encodedKey.slice(index + 1, index + 3))) {
      bytes.push(Number.parseInt(encodedKey.slice(index + 1, index + 3), 16));
      index += 2;
    } else {
      bytes.push(...encoder.encode(encodedKey[index]));
    }
  }
  return decoder.decode(Uint8Array.from(bytes));
}

/** The cursor of the local engine: the last key of the page in an opaque encoding. */
function encodeCursor(key: string): string {
  return Buffer.from(key, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, 'base64url').toString('utf8');
}

export interface LocalFileStoreEngineParams {
  /** The directory holding the store's documents, one JSON file each. */
  directory: string;
  /** The name of the partition key attribute, which every stored document carries. */
  partitionKey: string;
}

/**
 * The local engine of `walde dev`: one JSON file per document under the
 * store's directory, written atomically through a temporary file in the same
 * directory. It reproduces what the four operations depend on — the 400 KB
 * limit on a document, `put` replacing, `delete` succeeding on a missing
 * key, and a page that stops at `limit` items or at 1 MB of items — with an
 * opaque cursor. It does not reproduce scan order (files are read in name
 * order), throttling, or latency. The schema versions and the access guard
 * run above the engine, so the Lambda and `walde dev` share one code path
 * for them.
 */
export class LocalFileStoreEngine implements IStoreEngine {
  private readonly directory: string;
  private readonly partitionKey: string;

  constructor(params: LocalFileStoreEngineParams) {
    this.directory = params.directory;
    this.partitionKey = params.partitionKey;
  }

  async put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>> {
    const json = this.serialize(attributes);
    if (json.length === 0) {
      return err(new WaldeValidationError(`The document with the key "${key.value}" does not serialize to JSON.`));
    }
    const bytes = utf8ByteLength(json);
    if (bytes > STORE_DOCUMENT_MAX_BYTES) {
      return err(new WaldeValidationError(
        `The document with the key "${key.value}" is ${bytes} bytes as JSON; a document holds at most ${STORE_DOCUMENT_MAX_BYTES}.`,
        { key: key.value, bytes, maxBytes: STORE_DOCUMENT_MAX_BYTES },
      ));
    }

    const temporaryPath = path.join(this.directory, `.${encodeLocalStoreKey(key.value)}.${randomBytes(6).toString('hex')}${TEMPORARY_FILE_SUFFIX}`);
    const targetPath = this.fileOf(key.value);
    try {
      await fs.mkdir(this.directory, { recursive: true });
      await fs.writeFile(temporaryPath, json, 'utf8');
      await fs.rename(temporaryPath, targetPath);
      return ok(undefined);
    } catch (error) {
      return err(this.engineError('put', key.value, error));
    }
  }

  async get(key: StoreKey): Promise<Result<Option<StoreAttributes>, WaldeError>> {
    try {
      const json = await fs.readFile(this.fileOf(key.value), 'utf8');
      return ok(some(JSON.parse(json) as StoreAttributes));
    } catch (error) {
      if (isMissing(error)) {
        return ok(none());
      }
      return err(this.engineError('get', key.value, error));
    }
  }

  async delete(key: StoreKey): Promise<Result<void, WaldeError>> {
    try {
      await fs.unlink(this.fileOf(key.value));
      return ok(undefined);
    } catch (error) {
      if (isMissing(error)) {
        return ok(undefined);
      }
      return err(this.engineError('delete', key.value, error));
    }
  }

  /**
   * One page: the directory's files in name order, from the page a cursor
   * ended with, read until `limit` items are held or the items reach 1 MB.
   * The item that reaches the limit belongs to the page, as it does in
   * DynamoDB. The cursor names the last key of the page; a truncated file
   * name gives no key, so it is read from the document.
   */
  async scan(input: StoreEngineScan): Promise<Result<StoreEnginePage, WaldeError>> {
    let fileNames: string[];
    try {
      fileNames = (await fs.readdir(this.directory)).filter((fileName) => fileName.endsWith(FILE_SUFFIX)).sort();
    } catch (error) {
      if (isMissing(error)) {
        return ok({ items: [], nextCursor: '' });
      }
      return err(this.engineError('scan', '', error));
    }

    // A cursor resumes after the page's last file, wherever that file would
    // sort — even when it left between the two pages.
    const resumeAfter = input.cursor === undefined ? null : `${encodeLocalStoreKey(decodeCursor(input.cursor))}${FILE_SUFFIX}`;
    if (resumeAfter !== null) {
      fileNames = fileNames.filter((fileName) => fileName > resumeAfter);
    }

    const items: StoreAttributes[] = [];
    let bytes = 0;
    let lastFileName: string | null = null;
    for (const fileName of fileNames) {
      try {
        const json = await fs.readFile(path.join(this.directory, fileName), 'utf8');
        items.push(JSON.parse(json) as StoreAttributes);
        bytes += utf8ByteLength(json);
        lastFileName = fileName;
      } catch (error) {
        return err(this.engineError('scan', decodeLocalStoreKey(fileName.slice(0, -FILE_SUFFIX.length)), error));
      }

      const limitReached = input.limit !== undefined && items.length >= input.limit;
      const pageFull = bytes >= STORE_PAGE_MAX_BYTES;
      if (limitReached || pageFull) {
        break;
      }
    }

    const lastPosition = lastFileName === null ? -1 : fileNames.indexOf(lastFileName);
    const more = lastPosition !== -1 && lastPosition < fileNames.length - 1;
    if (!more || lastFileName === null) {
      return ok({ items, nextCursor: '' });
    }
    const lastKey = this.keyOf(items[items.length - 1]);
    return ok({ items, nextCursor: encodeCursor(lastKey) });
  }

  private fileOf(key: string): string {
    return path.join(this.directory, `${encodeLocalStoreKey(key)}${FILE_SUFFIX}`);
  }

  /** The key of a stored document, read from the key attribute it carries. */
  private keyOf(attributes: StoreAttributes): string {
    const value = attributes[this.partitionKey];
    return typeof value === 'string' ? value : String(value);
  }

  private serialize(attributes: StoreAttributes): string {
    try {
      return JSON.stringify(attributes) ?? '';
    } catch {
      return '';
    }
  }

  private engineError(operation: string, key: string, error: unknown): WaldeStoreEngineError {
    const cause = error instanceof Error ? error : new Error(String(error));
    return new WaldeStoreEngineError(
      `The local store engine could not ${operation} the document${key === '' ? '' : ` "${key}"`}: ${cause.name}: ${cause.message}`,
      cause,
      { operation, key, errorName: cause.name },
    );
  }
}
