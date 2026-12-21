import { promises as fs } from 'fs';
import * as path from 'path';

import { err, none, ok, some } from '@/std';
import type { Option, Result } from '@/std';
import { WaldeFilesEngineError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeFile, WaldeFilesPage, WaldeFileSummary } from '@/sdk/domain/entities/file';
import type {
  FilesEngineList,
  FilesEngineLocation,
  FilesEnginePut,
  FilesEngineRead,
  FilesEngineReadOutcome,
  IFilesEngine,
} from '@/sdk/domain/ports/out/files-engine';

/** The suffix of the sidecar that keeps a local file's metadata. */
export const LOCAL_FILE_METADATA_SUFFIX = '.metadata';
/** The suffix of a write in flight, renamed onto the file once it is whole. */
const LOCAL_FILE_PARTIAL_SUFFIX = '.walde-partial';
/** The version of the sidecar document, its first field. */
export const LOCAL_FILE_METADATA_API_VERSION = '2026-12-18';

/** The sidecar of one local file: the content type it was written with and the instant of the write. */
export interface LocalFileMetadataV1 {
  readonly apiVersion: typeof LOCAL_FILE_METADATA_API_VERSION;
  readonly contentType: string;
  readonly modifiedAt: string;
}

export interface LocalFilesEngineParams {
  /** The directory every store's directory sits under: `dev/cloud/.walde/files`. */
  readonly root: string;
  readonly now: () => Date;
}

function isMissing(error: unknown): boolean {
  const code = typeof error === 'object' && error !== null ? (error as { code?: unknown }).code : undefined;
  return code === 'ENOENT' || code === 'ENOTDIR';
}

function wholeSecond(date: Date): string {
  return new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString();
}

function encodeCursor(lastPath: string): string {
  return Buffer.from(lastPath, 'utf8').toString('base64url');
}

function decodeCursor(cursor: string): string {
  return Buffer.from(cursor, 'base64url').toString('utf8');
}

/** Paths compared as S3 compares keys: by their UTF-8 bytes. */
function byKeyBytes(left: string, right: string): number {
  return Buffer.compare(Buffer.from(left, 'utf8'), Buffer.from(right, 'utf8'));
}

/** A sidecar as this engine wrote it; any other content is a damaged sidecar, never a guess. */
function parseMetadata(raw: string, sidecarPath: string): LocalFileMetadataV1 {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    parsed = null;
  }
  const candidate = parsed as Partial<LocalFileMetadataV1> | null;
  if (
    candidate === null || typeof candidate !== 'object'
    || candidate.apiVersion !== LOCAL_FILE_METADATA_API_VERSION
    || typeof candidate.contentType !== 'string'
    || typeof candidate.modifiedAt !== 'string'
  ) {
    throw new Error(`the sidecar "${sidecarPath}" is not file metadata of apiVersion ${LOCAL_FILE_METADATA_API_VERSION}; delete the file and its sidecar, or write the file again`);
  }
  return { apiVersion: candidate.apiVersion, contentType: candidate.contentType, modifiedAt: candidate.modifiedAt };
}

/**
 * The engine of `walde dev`: each file of a store at
 * `<root>/<store>/<path>`, its metadata in a sidecar `<path>.metadata`
 * holding the content type and the modification instant. Every write
 * replaces, a delete of a missing file succeeds, a listing skips the
 * sidecars and lists paths in the byte order S3 lists keys, and a read
 * checks the size before it loads a byte. Local data never reaches AWS.
 */
export class LocalFilesEngine implements IFilesEngine {
  constructor(private readonly params: LocalFilesEngineParams) {}

  /** The local file of a location: `<root>/<store>/<path>`. */
  fileOf(location: Pick<FilesEngineLocation, 'store' | 'path'>): string {
    return path.join(this.params.root, location.store, ...location.path.split('/'));
  }

  /** The metadata of a local file, or `none` when it does not exist. */
  async metadataOf(location: Pick<FilesEngineLocation, 'store' | 'path'>): Promise<Option<{ size: number; metadata: LocalFileMetadataV1 }>> {
    const filePath = this.fileOf(location);
    try {
      const [stat, raw] = await Promise.all([fs.stat(filePath), fs.readFile(filePath + LOCAL_FILE_METADATA_SUFFIX, 'utf8')]);
      if (!stat.isFile()) {
        return none();
      }
      return some({ size: stat.size, metadata: parseMetadata(raw, filePath + LOCAL_FILE_METADATA_SUFFIX) });
    } catch (error) {
      if (isMissing(error)) {
        return none();
      }
      throw error;
    }
  }

  async put(input: FilesEnginePut): Promise<Result<WaldeFile, WaldeError>> {
    const filePath = this.fileOf(input);
    const modifiedAt = wholeSecond(this.params.now());
    const metadata: LocalFileMetadataV1 = { apiVersion: LOCAL_FILE_METADATA_API_VERSION, contentType: input.contentType, modifiedAt };
    try {
      await fs.mkdir(path.dirname(filePath), { recursive: true });
      const temporary = `${filePath}.${process.pid}${LOCAL_FILE_PARTIAL_SUFFIX}`;
      await fs.writeFile(temporary, input.body);
      await fs.writeFile(filePath + LOCAL_FILE_METADATA_SUFFIX, JSON.stringify(metadata), 'utf8');
      await fs.rename(temporary, filePath);
    } catch (error) {
      return err(this.failure(input, 'put', error));
    }
    return ok({ path: input.path, size: input.body.byteLength, contentType: input.contentType, modifiedAt });
  }

  async get(input: FilesEngineLocation): Promise<Result<Option<WaldeFile>, WaldeError>> {
    try {
      const found = await this.metadataOf(input);
      if (found.isNone()) {
        return ok(none());
      }
      return ok(some<WaldeFile>({ path: input.path, size: found.value.size, contentType: found.value.metadata.contentType, modifiedAt: found.value.metadata.modifiedAt }));
    } catch (error) {
      return err(this.failure(input, 'get', error));
    }
  }

  async read(input: FilesEngineRead): Promise<Result<Option<FilesEngineReadOutcome>, WaldeError>> {
    try {
      const found = await this.metadataOf(input);
      if (found.isNone()) {
        return ok(none());
      }
      if (found.value.size > input.maxBytes) {
        return ok(some<FilesEngineReadOutcome>({ outcome: 'too-large', size: found.value.size }));
      }
      const body = new Uint8Array(await fs.readFile(this.fileOf(input)));
      return ok(some<FilesEngineReadOutcome>({ outcome: 'loaded', contentType: found.value.metadata.contentType, size: body.byteLength, body }));
    } catch (error) {
      return err(this.failure(input, 'read', error));
    }
  }

  async delete(input: FilesEngineLocation): Promise<Result<void, WaldeError>> {
    const filePath = this.fileOf(input);
    try {
      await fs.rm(filePath, { force: true });
      await fs.rm(filePath + LOCAL_FILE_METADATA_SUFFIX, { force: true });
    } catch (error) {
      return err(this.failure(input, 'delete', error));
    }
    return ok(undefined);
  }

  async list(input: FilesEngineList): Promise<Result<WaldeFilesPage, WaldeError>> {
    const storeDirectory = path.join(this.params.root, input.store);
    let paths: string[];
    try {
      paths = (await this.walk(storeDirectory, ''))
        .filter((filePath): boolean => filePath.startsWith(input.pathPrefix))
        .sort(byKeyBytes);
    } catch (error) {
      return err(this.failure({ store: input.store, path: input.pathPrefix }, 'list', error));
    }
    const after = input.cursor === '' ? null : decodeCursor(input.cursor);
    const remaining = after === null ? paths : paths.filter((filePath): boolean => byKeyBytes(filePath, after) > 0);
    const page = remaining.slice(0, input.limit);
    const items: WaldeFileSummary[] = [];
    try {
      for (const filePath of page) {
        const found = await this.metadataOf({ store: input.store, path: filePath });
        if (found.isSome()) {
          items.push({ path: filePath, size: found.value.size, modifiedAt: found.value.metadata.modifiedAt });
        }
      }
    } catch (error) {
      return err(this.failure({ store: input.store, path: input.pathPrefix }, 'list', error));
    }
    const nextCursor = remaining.length > page.length && page.length > 0 ? encodeCursor(page[page.length - 1]) : '';
    return ok({ items, nextCursor });
  }

  /** The paths of every file under a directory, sidecars and in-flight writes excluded; a missing directory holds none. */
  private async walk(directory: string, relative: string): Promise<string[]> {
    let entries;
    try {
      entries = await fs.readdir(directory, { withFileTypes: true });
    } catch (error) {
      if (isMissing(error)) {
        return [];
      }
      throw error;
    }
    const found: string[] = [];
    for (const entry of entries) {
      const entryPath = relative === '' ? entry.name : `${relative}/${entry.name}`;
      if (entry.isDirectory()) {
        found.push(...await this.walk(path.join(directory, entry.name), entryPath));
      } else if (entry.isFile() && !entry.name.endsWith(LOCAL_FILE_METADATA_SUFFIX) && !entry.name.endsWith(LOCAL_FILE_PARTIAL_SUFFIX)) {
        found.push(entryPath);
      }
    }
    return found;
  }

  private failure(input: Pick<FilesEngineLocation, 'store' | 'path'>, operation: string, error: unknown): WaldeFilesEngineError {
    const cause = error instanceof Error ? error : new Error(String(error));
    const errorName = typeof (error as { code?: unknown })?.code === 'string' ? (error as { code: string }).code : cause.name;
    return new WaldeFilesEngineError(
      `File store "${input.store}": the local ${operation} of "${input.path}" failed (${errorName}): ${cause.message}.`,
      cause,
      { fileStore: input.store, path: input.path, operation, errorName },
    );
  }
}
