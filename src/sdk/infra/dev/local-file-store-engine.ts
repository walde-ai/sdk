import { createHash, randomBytes } from 'crypto';
import { promises as fs } from 'fs';
import * as path from 'path';

import { Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { WaldeStoreEngineError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { StoreConditionNode, StoreConditionValue, StoreSortKeyRangeNode } from '@/sdk/domain/entities/store-condition';
import type {
  StoreAddValue,
  StoreAttributes,
  StoreIndexDefinition,
  StoreKey,
} from '@/sdk/domain/entities/store-definition';
import { STORE_DOCUMENT_MAX_BYTES, STORE_PAGE_MAX_BYTES } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine } from '@/sdk/domain/ports/out/store-engine';
import type {
  StoreEngineCreateOutcome,
  StoreEnginePage,
  StoreEngineQuery,
  StoreEngineScan,
  StoreEngineUpdate,
  StoreEngineUpdateOutcome,
} from '@/sdk/domain/ports/out/store-engine';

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
  return cutLocalStoreFileName(encodeKeyPart(key));
}

/** The separator of a composite key's two encoded values: a plus sign, which the encoding of a value always escapes. */
export const LOCAL_STORE_COMPOSITE_SEPARATOR = '+';

/**
 * The file name of one document of a store with a sort key: the partition
 * and sort values, each encoded as `encodeLocalStoreKey` encodes a key,
 * joined by a plus sign the encoding always escapes inside a value, then
 * cut by the same rule.
 */
export function encodeLocalStoreCompositeKey(partitionValue: string, sortValue: string): string {
  return cutLocalStoreFileName(`${encodeKeyPart(partitionValue)}${LOCAL_STORE_COMPOSITE_SEPARATOR}${encodeKeyPart(sortValue)}`);
}

function encodeKeyPart(value: string): string {
  return [...value]
    .map((character): string => (SAFE_KEY_CHARACTERS.test(character) ? character : percentEncode(character)))
    .join('');
}

function cutLocalStoreFileName(encoded: string): string {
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

/** The cursor of the local engine: the position of the page's last item, in an opaque encoding. */
function encodeCursor(position: unknown): string {
  return Buffer.from(JSON.stringify(position), 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): unknown {
  return JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8'));
}

/** How a bigint is written in a local document file, which JSON cannot hold otherwise. */
const BIGINT_TAG = '$walde:bigint';

function serializeDocument(attributes: StoreAttributes): string {
  try {
    return JSON.stringify(attributes, (_key, value: unknown) => (typeof value === 'bigint' ? { [BIGINT_TAG]: value.toString() } : value)) ?? '';
  } catch {
    return '';
  }
}

/**
 * Read a document file back: a tagged bigint becomes a number when it fits
 * in 2^53 and a bigint otherwise, the rule the DynamoDB engine reads
 * Numbers by.
 */
function parseDocument(json: string): StoreAttributes {
  return JSON.parse(json, (_key, value: unknown) => {
    if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
      const keys = Object.keys(value);
      if (keys.length === 1 && keys[0] === BIGINT_TAG && typeof (value as Record<string, unknown>)[BIGINT_TAG] === 'string') {
        return normalizeNumber(BigInt((value as Record<string, string>)[BIGINT_TAG]));
      }
    }
    return value;
  }) as StoreAttributes;
}

function normalizeNumber(value: number | bigint): number | bigint {
  if (typeof value === 'bigint' && value <= BigInt(Number.MAX_SAFE_INTEGER) && value >= BigInt(Number.MIN_SAFE_INTEGER)) {
    return Number(value);
  }
  return value;
}

function isNumeric(value: unknown): value is number | bigint {
  return typeof value === 'number' || typeof value === 'bigint';
}

/** The sum DynamoDB's `ADD` computes, exact on integers whatever their size. */
function addNumbers(left: number | bigint, right: number | bigint): number | bigint {
  const integral = (value: number | bigint): boolean => typeof value === 'bigint' || Number.isInteger(value);
  if (integral(left) && integral(right)) {
    return normalizeNumber(BigInt(left) + BigInt(right));
  }
  return Number(left) + Number(right);
}

function compareNumbers(left: number | bigint, right: number | bigint): number {
  if ((typeof left === 'bigint' || Number.isInteger(left)) && (typeof right === 'bigint' || Number.isInteger(right))) {
    const difference = BigInt(left) - BigInt(right);
    return difference === 0n ? 0 : difference < 0n ? -1 : 1;
  }
  return Number(left) === Number(right) ? 0 : Number(left) < Number(right) ? -1 : 1;
}

/** Compare two strings by their UTF-8 bytes, as DynamoDB orders strings. */
export function compareUtf8(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

/**
 * Compare a stored value with a condition value the way DynamoDB does: numbers
 * with numbers, strings by UTF-8 bytes, booleans only for equality. Values of
 * different types do not compare: the answer is null.
 */
function compareValues(stored: unknown, value: StoreConditionValue): number | null {
  if (isNumeric(stored) && isNumeric(value)) {
    return compareNumbers(stored, value);
  }
  if (typeof stored === 'string' && typeof value === 'string') {
    return compareUtf8(stored, value);
  }
  if (typeof stored === 'boolean' && typeof value === 'boolean') {
    return stored === value ? 0 : null;
  }
  return null;
}

function isPresent(document: StoreAttributes | undefined, attribute: string): boolean {
  return document !== undefined && Object.prototype.hasOwnProperty.call(document, attribute) && document[attribute] !== undefined;
}

/**
 * Whether a condition holds on a stored document, or on no document: a
 * missing document has no attribute, so only `notExists` and `ne` hold on it.
 */
export function evaluateLocalStoreCondition(node: StoreConditionNode, document: StoreAttributes | undefined): boolean {
  switch (node.kind) {
    case 'exists':
      return isPresent(document, node.attribute);
    case 'notExists':
      return !isPresent(document, node.attribute);
    case 'beginsWith': {
      const stored = document?.[node.attribute];
      return typeof stored === 'string' && stored.startsWith(node.value);
    }
    case 'compare': {
      if (!isPresent(document, node.attribute)) {
        return node.operator === 'ne';
      }
      const order = compareValues(document![node.attribute], node.value);
      switch (node.operator) {
        case 'eq': return order === 0;
        case 'ne': return order !== 0;
        case 'gt': return order !== null && order > 0 && typeof node.value !== 'boolean';
        case 'gte': return order !== null && order >= 0 && typeof node.value !== 'boolean';
        case 'lt': return order !== null && order < 0 && typeof node.value !== 'boolean';
        case 'lte': return order !== null && order <= 0 && typeof node.value !== 'boolean';
      }
      return false;
    }
    case 'and':
      return node.conditions.every((condition) => evaluateLocalStoreCondition(condition, document));
  }
}

function inRange(value: string, range: StoreSortKeyRangeNode): boolean {
  switch (range.kind) {
    case 'between':
      return compareUtf8(value, range.low) >= 0 && compareUtf8(value, range.high) <= 0;
    case 'beginsWith':
      return value.startsWith(range.prefix);
    case 'compare': {
      const order = compareUtf8(value, range.value);
      switch (range.operator) {
        case 'eq': return order === 0;
        case 'gt': return order > 0;
        case 'gte': return order >= 0;
        case 'lt': return order < 0;
        case 'lte': return order <= 0;
      }
    }
  }
  return false;
}

function comparePositions(left: readonly string[], right: readonly string[]): number {
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const order = compareUtf8(left[index] ?? '', right[index] ?? '');
    if (order !== 0) {
      return order;
    }
  }
  return 0;
}

let localStoreLock: Promise<unknown> = Promise.resolve();

/**
 * Run a function under the process-wide lock of the local engine: every
 * write, `create`, `update` and transaction of every local store runs one at
 * a time, so a condition read and the write it guards are never interleaved
 * with another write. Conflicts between transactions therefore never occur
 * locally.
 */
export function withLocalStoreLock<T>(work: () => Promise<T>): Promise<T> {
  const run = localStoreLock.then(work, work);
  localStoreLock = run.catch((): undefined => undefined);
  return run;
}

export interface LocalFileStoreEngineParams {
  /** The directory holding the store's documents, one JSON file each. */
  directory: string;
  /** The name of the partition key attribute, which every stored document carries. */
  partitionKey: string;
  /** The name of the sort key attribute, or null (the default) for a store without one. */
  sortKey?: string | null;
  /** The store's indexes, which `query` may read. */
  indexes?: readonly StoreIndexDefinition[];
}

/** A document prepared for a write, before any file is touched. */
export interface LocalStoreWrite {
  readonly key: StoreKey;
  /** The attributes to write, or null to delete the document. */
  readonly attributes: StoreAttributes | null;
}

/**
 * The local engine of `walde dev`: one JSON file per document under the
 * store's directory, written atomically through a temporary file in the same
 * directory. It reproduces what the operations depend on — the 400 KB limit
 * on a document, `put` replacing, `create` never replacing, `delete`
 * succeeding on a missing key, `update` with its condition, `SET` and `ADD`,
 * a page that stops at `limit` items or at 1 MB of items, and `query` in
 * sort-key order by UTF-8 bytes — with an opaque cursor. Writes run under
 * one process-wide lock (`withLocalStoreLock`). It does not reproduce scan
 * order (files are read in name order), throttling, latency, index lag, or
 * transaction conflicts. The schema versions and the access guard run above
 * the engine, so the Lambda and `walde dev` share one code path for them.
 */
export class LocalFileStoreEngine implements IStoreEngine {
  private readonly directory: string;
  private readonly partitionKey: string;
  private readonly sortKey: string | null;
  private readonly indexes: readonly StoreIndexDefinition[];

  constructor(params: LocalFileStoreEngineParams) {
    this.directory = params.directory;
    this.partitionKey = params.partitionKey;
    this.sortKey = params.sortKey ?? null;
    this.indexes = params.indexes ?? [];
  }

  async put(key: StoreKey, attributes: StoreAttributes): Promise<Result<void, WaldeError>> {
    return await withLocalStoreLock(async () => {
      const prepared = this.prepareDocument(key, { ...attributes, ...keyAttributesOf(key) });
      if (prepared.isErr()) {
        return err(prepared.unwrapErr());
      }
      return await this.writeFile(key, prepared.unwrap(), 'put');
    });
  }

  async create(key: StoreKey, attributes: StoreAttributes): Promise<Result<StoreEngineCreateOutcome, WaldeError>> {
    return await withLocalStoreLock(async (): Promise<Result<StoreEngineCreateOutcome, WaldeError>> => {
      const prepared = this.prepareDocument(key, { ...attributes, ...keyAttributesOf(key) });
      if (prepared.isErr()) {
        return err(prepared.unwrapErr());
      }
      const existing = await this.readDocument(key, 'create');
      if (existing.isErr()) {
        return err(existing.unwrapErr());
      }
      if (existing.unwrap() !== undefined) {
        return ok({ outcome: 'exists' });
      }
      const written = await this.writeFile(key, prepared.unwrap(), 'create');
      return written.isErr() ? err(written.unwrapErr()) : ok({ outcome: 'created' });
    });
  }

  async get(key: StoreKey): Promise<Result<Option<StoreAttributes>, WaldeError>> {
    const found = await this.readDocument(key, 'get');
    if (found.isErr()) {
      return err(found.unwrapErr());
    }
    const document = found.unwrap();
    return ok(document === undefined ? none() : some(document));
  }

  async delete(key: StoreKey): Promise<Result<void, WaldeError>> {
    return await withLocalStoreLock(async () => await this.deleteFile(key));
  }

  async update(input: StoreEngineUpdate): Promise<Result<StoreEngineUpdateOutcome, WaldeError>> {
    return await withLocalStoreLock(async (): Promise<Result<StoreEngineUpdateOutcome, WaldeError>> => {
      const existing = await this.readDocument(input.key, 'update');
      if (existing.isErr()) {
        return err(existing.unwrapErr());
      }
      const current = existing.unwrap();
      if (input.when !== undefined && !evaluateLocalStoreCondition(input.when, current)) {
        return ok({ outcome: 'condition-failed' });
      }
      const updated = this.applyUpdate(input.key, current, input.set, input.add);
      if (updated.isErr()) {
        return err(updated.unwrapErr());
      }
      const written = await this.writeFile(input.key, updated.unwrap(), 'update');
      return written.isErr() ? err(written.unwrapErr()) : ok({ outcome: 'updated' });
    });
  }

  /**
   * One page: the directory's files in name order, from the page a cursor
   * ended with, read until `limit` items are held or the items reach 1 MB.
   * The item that reaches the limit belongs to the page, as it does in
   * DynamoDB. The cursor names the page's last file.
   */
  async scan(input: StoreEngineScan): Promise<Result<StoreEnginePage, WaldeError>> {
    let fileNames: string[];
    try {
      fileNames = await this.documentFileNames();
    } catch (error) {
      return err(this.engineError('scan', '', error));
    }

    // A cursor resumes after the page's last file, wherever that file would
    // sort — even when it left between the two pages.
    const resumeAfter = input.cursor === undefined || input.cursor === '' ? null : String(decodeCursor(input.cursor));
    if (resumeAfter !== null) {
      fileNames = fileNames.filter((fileName) => fileName > resumeAfter);
    }

    const items: StoreAttributes[] = [];
    let bytes = 0;
    let lastFileName: string | null = null;
    for (const fileName of fileNames) {
      try {
        const json = await fs.readFile(path.join(this.directory, fileName), 'utf8');
        items.push(parseDocument(json));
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
    return ok({ items, nextCursor: encodeCursor(lastFileName) });
  }

  /**
   * One page of one partition of the table or of an index: every document
   * is read, those of the partition (and, on an index, carrying its key
   * attributes as strings) within the range are kept and sorted by their
   * sort key's UTF-8 bytes, then by the table's key, and the page is cut at
   * `limit` items or 1 MB. The cursor is the position of the page's last
   * item.
   */
  async query(input: StoreEngineQuery): Promise<Result<StoreEnginePage, WaldeError>> {
    const index = input.index === undefined ? undefined : this.indexes.find((candidate) => candidate.name === input.index);
    if (input.index !== undefined && index === undefined) {
      return err(this.engineError('query', '', new Error(`The store declares no index "${input.index}".`)));
    }
    const partitionKey = index === undefined ? this.partitionKey : index.partitionKey;
    const sortKey = index === undefined ? this.sortKey : index.sortKey;

    let documents: Array<{ attributes: StoreAttributes; bytes: number }>;
    try {
      documents = [];
      for (const fileName of await this.documentFileNames()) {
        const json = await fs.readFile(path.join(this.directory, fileName), 'utf8');
        documents.push({ attributes: parseDocument(json), bytes: utf8ByteLength(json) });
      }
    } catch (error) {
      return err(this.engineError('query', input.partitionValue, error));
    }

    const positionOf = (attributes: StoreAttributes): string[] => [
      sortKey === null ? '' : String(attributes[sortKey]),
      String(attributes[this.partitionKey]),
      this.sortKey === null ? '' : String(attributes[this.sortKey]),
    ];
    const direction = input.descending === true ? -1 : 1;
    let matching = documents
      .filter(({ attributes }) => attributes[partitionKey] === input.partitionValue)
      .filter(({ attributes }) => sortKey === null || (typeof attributes[sortKey] === 'string' && attributes[sortKey] !== ''))
      .filter(({ attributes }) => input.range === undefined || sortKey === null || inRange(String(attributes[sortKey]), input.range))
      .map((document) => ({ ...document, position: positionOf(document.attributes) }))
      .sort((left, right) => direction * comparePositions(left.position, right.position));

    if (input.cursor !== undefined && input.cursor !== '') {
      const after = decodeCursor(input.cursor) as string[];
      matching = matching.filter((document) => direction * comparePositions(document.position, after) > 0);
    }

    const items: StoreAttributes[] = [];
    let bytes = 0;
    let taken = 0;
    for (const document of matching) {
      items.push(document.attributes);
      bytes += document.bytes;
      taken += 1;
      if ((input.limit !== undefined && items.length >= input.limit) || bytes >= STORE_PAGE_MAX_BYTES) {
        break;
      }
    }
    const more = taken < matching.length;
    return ok({ items, nextCursor: more ? encodeCursor(matching[taken - 1].position) : '' });
  }

  /** The stored document of a key, or undefined; no lock is taken. */
  async readDocument(key: StoreKey, operation: string): Promise<Result<StoreAttributes | undefined, WaldeError>> {
    try {
      const json = await fs.readFile(this.fileOf(key), 'utf8');
      return ok(parseDocument(json));
    } catch (error) {
      if (isMissing(error)) {
        return ok(undefined);
      }
      return err(this.engineError(operation, describeKey(key), error));
    }
  }

  /**
   * The document an update leaves: the stored one (or the key alone), the
   * attributes set, and each number added to its current value, zero when
   * absent. Adding to a value that is not a number is refused, as DynamoDB
   * refuses it.
   */
  applyUpdate(
    key: StoreKey,
    current: StoreAttributes | undefined,
    set: StoreAttributes,
    add: Readonly<Record<string, StoreAddValue>>,
  ): Result<StoreAttributes, WaldeError> {
    const next: StoreAttributes = { ...(current ?? {}), ...keyAttributesOf(key) };
    for (const [attribute, value] of Object.entries(set)) {
      if (value !== undefined) {
        next[attribute] = value;
      }
    }
    for (const [attribute, value] of Object.entries(add)) {
      const stored = next[attribute];
      if (stored !== undefined && !isNumeric(stored)) {
        return err(this.engineError('update', describeKey(key), Object.assign(
          new Error(`An operand in the update expression has an incorrect data type: "${attribute}" is not a number.`),
          { name: 'ValidationException' },
        )));
      }
      next[attribute] = addNumbers(stored === undefined ? 0 : stored as number | bigint, value);
    }
    return this.prepareDocument(key, next);
  }

  /** Check a document's size before it is written, as DynamoDB would. */
  prepareDocument(key: StoreKey, attributes: StoreAttributes): Result<StoreAttributes, WaldeError> {
    const json = serializeDocument(attributes);
    if (json.length === 0) {
      return err(new WaldeValidationError(`The document with the key "${describeKey(key)}" does not serialize to JSON.`));
    }
    const bytes = utf8ByteLength(json);
    if (bytes > STORE_DOCUMENT_MAX_BYTES) {
      return err(new WaldeValidationError(
        `The document with the key "${describeKey(key)}" is ${bytes} bytes as JSON; a document holds at most ${STORE_DOCUMENT_MAX_BYTES}.`,
        { key: describeKey(key), bytes, maxBytes: STORE_DOCUMENT_MAX_BYTES },
      ));
    }
    return ok(attributes);
  }

  /** Write or delete one prepared document; no lock is taken. */
  async apply(write: LocalStoreWrite, operation: string): Promise<Result<void, WaldeError>> {
    return write.attributes === null
      ? await this.deleteFile(write.key)
      : await this.writeFile(write.key, write.attributes, operation);
  }

  private async writeFile(key: StoreKey, attributes: StoreAttributes, operation: string): Promise<Result<void, WaldeError>> {
    const json = serializeDocument(attributes);
    const temporaryPath = path.join(this.directory, `.${this.fileBaseOf(key)}.${randomBytes(6).toString('hex')}${TEMPORARY_FILE_SUFFIX}`);
    try {
      await fs.mkdir(this.directory, { recursive: true });
      await fs.writeFile(temporaryPath, json, 'utf8');
      await fs.rename(temporaryPath, this.fileOf(key));
      return ok(undefined);
    } catch (error) {
      return err(this.engineError(operation, describeKey(key), error));
    }
  }

  private async deleteFile(key: StoreKey): Promise<Result<void, WaldeError>> {
    try {
      await fs.unlink(this.fileOf(key));
      return ok(undefined);
    } catch (error) {
      if (isMissing(error)) {
        return ok(undefined);
      }
      return err(this.engineError('delete', describeKey(key), error));
    }
  }

  private async documentFileNames(): Promise<string[]> {
    try {
      return (await fs.readdir(this.directory)).filter((fileName) => fileName.endsWith(FILE_SUFFIX)).sort();
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
  }

  private fileBaseOf(key: StoreKey): string {
    return key.sort === undefined ? encodeLocalStoreKey(key.value) : encodeLocalStoreCompositeKey(key.value, key.sort.value);
  }

  private fileOf(key: StoreKey): string {
    return path.join(this.directory, `${this.fileBaseOf(key)}${FILE_SUFFIX}`);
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

function keyAttributesOf(key: StoreKey): StoreAttributes {
  return key.sort === undefined ? { [key.name]: key.value } : { [key.name]: key.value, [key.sort.name]: key.sort.value };
}

function describeKey(key: StoreKey): string {
  return key.sort === undefined ? key.value : `${key.value} / ${key.sort.value}`;
}
