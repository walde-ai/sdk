import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeFile, WaldeFilesPage } from '@/sdk/domain/entities/file';

/**
 * Where a file lives, as the engine port takes it: the store's name (for
 * the engine's errors), the store's key prefix (`private/<store>/`), and
 * the file's path inside the store. The engine composes the key.
 */
export interface FilesEngineLocation {
  readonly store: string;
  readonly prefix: string;
  readonly path: string;
}

/** One write: the bytes and the content type, kept verbatim. Every write replaces. */
export interface FilesEnginePut extends FilesEngineLocation {
  readonly body: Uint8Array;
  readonly contentType: string;
}

/** One read: load the file only when it is at most `maxBytes`. */
export interface FilesEngineRead extends FilesEngineLocation {
  readonly maxBytes: number;
}

/**
 * What a read found: the loaded file, or a file over the cap, whose size
 * the engine read without loading a byte.
 */
export type FilesEngineReadOutcome =
  | { readonly outcome: 'loaded'; readonly contentType: string; readonly size: number; readonly body: Uint8Array }
  | { readonly outcome: 'too-large'; readonly size: number };

/**
 * One listing: the store, its prefix, the path prefix inside the store
 * (`''` for the whole store), the page size, and the cursor a previous
 * page returned (`''` to start).
 */
export interface FilesEngineList {
  readonly store: string;
  readonly prefix: string;
  readonly pathPrefix: string;
  readonly limit: number;
  readonly cursor: string;
}

/**
 * The engine port: the operations a file store's files go through, in
 * plain data, so no storage vocabulary reaches the domain. `put` replaces,
 * `get` answers the metadata or its absence, `read` loads the bytes under
 * a cap, `delete` succeeds on a missing file, and `list` answers one page
 * in the order the storage lists keys. A failure of the storage resolves
 * to `WaldeFilesEngineError`.
 */
export interface IFilesEngine {
  put(input: FilesEnginePut): Promise<Result<WaldeFile, WaldeError>>;
  get(input: FilesEngineLocation): Promise<Result<Option<WaldeFile>, WaldeError>>;
  read(input: FilesEngineRead): Promise<Result<Option<FilesEngineReadOutcome>, WaldeError>>;
  delete(input: FilesEngineLocation): Promise<Result<void, WaldeError>>;
  list(input: FilesEngineList): Promise<Result<WaldeFilesPage, WaldeError>>;
}

/**
 * Builds the engine of the running site: the files bucket in AWS, the
 * local folder under `walde dev`. A missing configuration resolves to
 * `WaldeConfigurationError`.
 */
export interface IFilesEngineFactory {
  engine(): Promise<Result<IFilesEngine, WaldeError>>;
}
