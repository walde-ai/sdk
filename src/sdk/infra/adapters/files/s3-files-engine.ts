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

/** The S3 client as the engine uses it: one `send` per command. */
export interface S3FilesClient {
  send(command: unknown): Promise<unknown>;
}

/** The S3 command classes the engine issues. Structural, so a test can hand fakes in. */
export interface S3FilesCommands {
  PutObjectCommand: new (input: Record<string, unknown>) => unknown;
  HeadObjectCommand: new (input: Record<string, unknown>) => unknown;
  GetObjectCommand: new (input: Record<string, unknown>) => unknown;
  DeleteObjectCommand: new (input: Record<string, unknown>) => unknown;
  ListObjectsV2Command: new (input: Record<string, unknown>) => unknown;
}

export interface S3FilesEngineParams {
  readonly client: S3FilesClient;
  readonly commands: S3FilesCommands;
  readonly bucket: string;
  /** The current time; a write answers it as its modification instant. */
  readonly now: () => Date;
}

/** How many times a read starts over when the file changes between its metadata and its bytes. */
const READ_ATTEMPTS = 3;
/** The error names S3 answers for a key that holds no object. */
const MISSING_OBJECT_ERRORS: readonly string[] = Object.freeze(['NotFound', 'NoSuchKey']);

function errorNameOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string') {
    return (error as { name: string }).name;
  }
  return 'UnknownError';
}

function asError(error: unknown): Error {
  return error instanceof Error ? error : new Error(String(error));
}

/** An ISO 8601 instant in UTC with milliseconds, at the whole second S3 records. */
function wholeSecond(date: Date): string {
  return new Date(Math.floor(date.getTime() / 1000) * 1000).toISOString();
}

interface HeadObjectOutput {
  ContentLength?: number;
  ContentType?: string;
  LastModified?: Date;
  ETag?: string;
}

interface GetObjectOutput extends HeadObjectOutput {
  Body?: { transformToByteArray(): Promise<Uint8Array> };
}

interface ListObjectsV2Output {
  Contents?: { Key?: string; Size?: number; LastModified?: Date }[];
  IsTruncated?: boolean;
  NextContinuationToken?: string;
}

/**
 * The production engine: the files of every store of the site live in one
 * bucket, `<siteId>-files`, under `private/<store>/<path>`. The Lambda's
 * own credentials serve every operation, so the task's execution role,
 * holding the files policy the deploy wrote for it, is the boundary. A
 * write keeps the content type verbatim; a read checks the size with
 * `HeadObject` before any byte is loaded; a missing object reads as
 * `none`, and every other failure resolves to `WaldeFilesEngineError`.
 */
export class S3FilesEngine implements IFilesEngine {
  constructor(private readonly params: S3FilesEngineParams) {}

  async put(input: FilesEnginePut): Promise<Result<WaldeFile, WaldeError>> {
    try {
      await this.params.client.send(new this.params.commands.PutObjectCommand({
        Bucket: this.params.bucket,
        Key: input.prefix + input.path,
        Body: input.body,
        ContentType: input.contentType,
        ContentLength: input.body.byteLength,
      }));
    } catch (error) {
      return err(this.failure(input, 'put', error));
    }
    return ok({ path: input.path, size: input.body.byteLength, contentType: input.contentType, modifiedAt: wholeSecond(this.params.now()) });
  }

  async get(input: FilesEngineLocation): Promise<Result<Option<WaldeFile>, WaldeError>> {
    const head = await this.head(input, 'get');
    if (head.isErr()) {
      return err(head.unwrapErr());
    }
    const found = head.unwrap();
    if (found.isNone()) {
      return ok(none());
    }
    const file = this.fileOf(input, found.value);
    if (file === null) {
      return err(this.failure(input, 'get', new Error('HeadObject answered no ContentLength, ContentType or LastModified')));
    }
    return ok(some<WaldeFile>(file));
  }

  async read(input: FilesEngineRead): Promise<Result<Option<FilesEngineReadOutcome>, WaldeError>> {
    for (let attempt = 1; attempt <= READ_ATTEMPTS; attempt += 1) {
      const head = await this.head(input, 'read');
      if (head.isErr()) {
        return err(head.unwrapErr());
      }
      const found = head.unwrap();
      if (found.isNone()) {
        return ok(none());
      }
      const size = found.value.ContentLength;
      if (typeof size !== 'number') {
        return err(this.failure(input, 'read', new Error('HeadObject answered no ContentLength')));
      }
      if (size > input.maxBytes) {
        return ok(some<FilesEngineReadOutcome>({ outcome: 'too-large', size }));
      }
      let output: GetObjectOutput;
      try {
        output = await this.params.client.send(new this.params.commands.GetObjectCommand({
          Bucket: this.params.bucket,
          Key: input.prefix + input.path,
          IfMatch: found.value.ETag,
        })) as GetObjectOutput;
      } catch (error) {
        const name = errorNameOf(error);
        if (MISSING_OBJECT_ERRORS.includes(name)) {
          return ok(none());
        } else if (name === 'PreconditionFailed') {
          continue;
        } else {
          return err(this.failure(input, 'read', error));
        }
      }
      if (output.Body === undefined || typeof output.ContentType !== 'string') {
        return err(this.failure(input, 'read', new Error('GetObject answered no body or no ContentType')));
      }
      const body = await output.Body.transformToByteArray();
      return ok(some<FilesEngineReadOutcome>({
        outcome: 'loaded',
        contentType: output.ContentType,
        size: body.byteLength,
        body,
      }));
    }
    return err(this.failure(input, 'read', new Error(`the file changed during each of ${READ_ATTEMPTS} reads`)));
  }

  async delete(input: FilesEngineLocation): Promise<Result<void, WaldeError>> {
    try {
      await this.params.client.send(new this.params.commands.DeleteObjectCommand({
        Bucket: this.params.bucket,
        Key: input.prefix + input.path,
      }));
    } catch (error) {
      return err(this.failure(input, 'delete', error));
    }
    return ok(undefined);
  }

  async list(input: FilesEngineList): Promise<Result<WaldeFilesPage, WaldeError>> {
    let output: ListObjectsV2Output;
    try {
      output = await this.params.client.send(new this.params.commands.ListObjectsV2Command({
        Bucket: this.params.bucket,
        Prefix: input.prefix + input.pathPrefix,
        MaxKeys: input.limit,
        ...(input.cursor === '' ? {} : { ContinuationToken: input.cursor }),
      })) as ListObjectsV2Output;
    } catch (error) {
      return err(this.failure({ store: input.store, prefix: input.prefix, path: input.pathPrefix }, 'list', error));
    }
    const items: WaldeFileSummary[] = [];
    // A page with no object answers no Contents member at all.
    for (const object of output.Contents ?? []) {
      if (typeof object.Key !== 'string' || typeof object.Size !== 'number' || !(object.LastModified instanceof Date)) {
        return err(this.failure({ store: input.store, prefix: input.prefix, path: input.pathPrefix }, 'list', new Error('ListObjectsV2 answered an object without Key, Size or LastModified')));
      }
      if (object.Key.startsWith(input.prefix)) {
        items.push({ path: object.Key.slice(input.prefix.length), size: object.Size, modifiedAt: object.LastModified.toISOString() });
      }
    }
    const nextCursor = output.IsTruncated === true && typeof output.NextContinuationToken === 'string' ? output.NextContinuationToken : '';
    return ok({ items, nextCursor });
  }

  private async head(input: FilesEngineLocation, operation: string): Promise<Result<Option<HeadObjectOutput>, WaldeError>> {
    try {
      const output = await this.params.client.send(new this.params.commands.HeadObjectCommand({
        Bucket: this.params.bucket,
        Key: input.prefix + input.path,
      })) as HeadObjectOutput;
      return ok(some(output));
    } catch (error) {
      if (MISSING_OBJECT_ERRORS.includes(errorNameOf(error))) {
        return ok(none());
      }
      return err(this.failure(input, operation, error));
    }
  }

  /** The file a HeadObject describes, or `null` when S3 left out a member it always sends. */
  private fileOf(input: FilesEngineLocation, head: HeadObjectOutput): WaldeFile | null {
    if (typeof head.ContentLength !== 'number' || typeof head.ContentType !== 'string' || !(head.LastModified instanceof Date)) {
      return null;
    }
    return { path: input.path, size: head.ContentLength, contentType: head.ContentType, modifiedAt: head.LastModified.toISOString() };
  }

  private failure(input: FilesEngineLocation, operation: string, error: unknown): WaldeFilesEngineError {
    const cause = asError(error);
    const errorName = errorNameOf(error);
    return new WaldeFilesEngineError(
      `File store "${input.store}": the ${operation} of "${input.path}" failed (${errorName}): ${cause.message}.`,
      cause,
      { fileStore: input.store, path: input.path, operation, errorName, bucket: this.params.bucket },
    );
  }
}
