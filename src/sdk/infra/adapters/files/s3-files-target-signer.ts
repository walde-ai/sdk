import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError, WaldeFilesEngineError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { filesBucketName } from '@/sdk/domain/entities/resource-names';
import { FILES_DOWNLOAD_TARGET_SECONDS, FILES_UPLOAD_TARGET_SECONDS } from '@/sdk/domain/ports/out/files-target-signer';
import type {
  FilesSignedTarget,
  FilesSignedUploadTarget,
  FilesSignerSession,
  FilesSignRequest,
  FilesTargetOperation,
  FilesUploadSignRequest,
  IFilesSignerSessionProvider,
  IFilesTargetSigner,
} from '@/sdk/domain/ports/out/files-target-signer';
import { FILES_SIGNER_ENVIRONMENT } from './sts-files-signer-session-provider';

/** The S3 client class, the `GetObject` command, and the presigner. Structural, so a test can hand fakes in. */
export interface S3PresignModule {
  S3Client: new (config: Record<string, unknown>) => unknown;
  GetObjectCommand: new (input: Record<string, unknown>) => unknown;
  getSignedUrl: (client: unknown, command: unknown, options: { expiresIn: number }) => Promise<string>;
}

export type LoadS3PresignModule = () => Promise<S3PresignModule>;

let presignModulePromise: Promise<S3PresignModule> | null = null;

/** Load `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` on the first download target, never at module load. */
export const loadS3PresignModule: LoadS3PresignModule = (): Promise<S3PresignModule> => {
  if (presignModulePromise === null) {
    presignModulePromise = (async (): Promise<S3PresignModule> => {
      const [s3, presigner] = await Promise.all([import('@aws-sdk/client-s3'), import('@aws-sdk/s3-request-presigner')]);
      return {
        S3Client: s3.S3Client as unknown as S3PresignModule['S3Client'],
        GetObjectCommand: s3.GetObjectCommand as unknown as S3PresignModule['GetObjectCommand'],
        getSignedUrl: presigner.getSignedUrl as unknown as S3PresignModule['getSignedUrl'],
      };
    })();
  }
  return presignModulePromise;
};

/** One condition of a POST policy, as `@aws-sdk/s3-presigned-post` takes it. */
export type S3PostPolicyCondition = Record<string, string> | [string, string, string] | [string, number, number];

/** The presigned-post builder. Structural, so a test can hand a fake in. */
export interface S3PresignedPostModule {
  createPresignedPost: (client: unknown, options: {
    Bucket: string;
    Key: string;
    Conditions: S3PostPolicyCondition[];
    Fields: Record<string, string>;
    Expires: number;
  }) => Promise<{ url: string; fields: Record<string, string> }>;
}

export type LoadS3PresignedPostModule = () => Promise<S3PresignedPostModule>;

let presignedPostModulePromise: Promise<S3PresignedPostModule> | null = null;

/** Load `@aws-sdk/s3-presigned-post` on the first upload target, never at module load. */
export const loadS3PresignedPostModule: LoadS3PresignedPostModule = (): Promise<S3PresignedPostModule> => {
  if (presignedPostModulePromise === null) {
    presignedPostModulePromise = (async (): Promise<S3PresignedPostModule> => {
      const post = await import('@aws-sdk/s3-presigned-post');
      return { createPresignedPost: post.createPresignedPost as unknown as S3PresignedPostModule['createPresignedPost'] };
    })();
  }
  return presignedPostModulePromise;
};

/** The status the storage answers an accepted upload with. */
export const UPLOAD_SUCCESS_STATUS = '204';

export interface S3FilesTargetSignerParams {
  readonly sessions: IFilesSignerSessionProvider;
  readonly readEnvironment: (name: string) => string | undefined;
  readonly loadPresignModule: LoadS3PresignModule;
  readonly loadPresignedPostModule: LoadS3PresignedPostModule;
  readonly now: () => Date;
}

/**
 * The production signer: it takes a session of the task's signer role
 * from the provider and builds an S3 client on the session's credentials
 * (one per session). A download target is a presigned `GetObject` of the
 * one key for 300 seconds; an upload target is a POST policy of 600
 * seconds pinning the exact key, the exact `Content-Type`, the size range
 * from 1 byte to the store's `maxSizeBytes`, and the `204` answer. A failure
 * of the signing logs `files.signer.session.rejected` and resolves to
 * `WaldeFilesEngineError`.
 */
export class S3FilesTargetSigner implements IFilesTargetSigner {
  private client: { accessKeyId: string; client: unknown } | null = null;

  constructor(private readonly params: S3FilesTargetSignerParams) {}

  async sign(request: FilesSignRequest): Promise<Result<FilesSignedTarget, WaldeError>> {
    const prepared = await this.prepare(request, 'downloadTarget');
    if (prepared.isErr()) {
      return err(prepared.unwrapErr());
    }
    const { siteId, client, module } = prepared.unwrap();
    try {
      const signedAt = this.params.now();
      const url = await module.getSignedUrl(
        client,
        new module.GetObjectCommand({ Bucket: filesBucketName(siteId), Key: request.prefix + request.path }),
        { expiresIn: FILES_DOWNLOAD_TARGET_SECONDS },
      );
      return ok({ url, expiresAt: new Date(signedAt.getTime() + FILES_DOWNLOAD_TARGET_SECONDS * 1000).toISOString() });
    } catch (error) {
      return err(this.signingFailure(request, 'downloadTarget', error));
    }
  }

  async uploadTarget(request: FilesUploadSignRequest): Promise<Result<FilesSignedUploadTarget, WaldeError>> {
    const prepared = await this.prepare(request, 'uploadTarget');
    if (prepared.isErr()) {
      return err(prepared.unwrapErr());
    }
    const { siteId, client } = prepared.unwrap();
    try {
      const post = await this.params.loadPresignedPostModule();
      const signedAt = this.params.now();
      const bucket = filesBucketName(siteId);
      const key = request.prefix + request.path;
      const signed = await post.createPresignedPost(client, {
        Bucket: bucket,
        Key: key,
        // The library pins the bucket, the exact key, and every field below
        // (the exact Content-Type and the 204 answer) as conditions of the
        // policy; the size range is the one condition it cannot derive.
        Conditions: [['content-length-range', 1, request.maxSizeBytes]],
        Fields: { 'Content-Type': request.contentType, success_action_status: UPLOAD_SUCCESS_STATUS },
        Expires: FILES_UPLOAD_TARGET_SECONDS,
      });
      return ok({
        url: signed.url,
        fields: Object.freeze({ ...signed.fields }),
        expiresAt: new Date(signedAt.getTime() + FILES_UPLOAD_TARGET_SECONDS * 1000).toISOString(),
      });
    } catch (error) {
      return err(this.signingFailure(request, 'uploadTarget', error));
    }
  }

  /** The site id, a session of the signer role, and a client on it; or the refusal, already logged. */
  private async prepare(request: FilesSignRequest, operation: FilesTargetOperation): Promise<Result<{ siteId: string; client: unknown; module: S3PresignModule }, WaldeError>> {
    const siteId = this.params.readEnvironment(FILES_SIGNER_ENVIRONMENT.siteId)?.trim();
    if (siteId === undefined || siteId === '') {
      const error = new WaldeConfigurationError(
        `${FILES_SIGNER_ENVIRONMENT.siteId} is not configured. A file store derives the name of its bucket from the site id, which the deploy path injects into every user Cloud Lambda.`,
        { environmentVariable: FILES_SIGNER_ENVIRONMENT.siteId },
      );
      request.logger.error('files.signer.session.rejected', { fileStore: request.store, path: request.path, errorName: error.name });
      return err(error);
    }
    const session = await this.params.sessions.session({ store: request.store, path: request.path, operation, logger: request.logger });
    if (session.isErr()) {
      return err(session.unwrapErr());
    }
    try {
      const module = await this.params.loadPresignModule();
      return ok({ siteId, client: this.clientFor(module, session.unwrap()), module });
    } catch (error) {
      return err(this.signingFailure(request, operation, error));
    }
  }

  private signingFailure(request: FilesSignRequest, operation: FilesTargetOperation, error: unknown): WaldeFilesEngineError {
    const cause = error instanceof Error ? error : new Error(String(error));
    request.logger.error('files.signer.session.rejected', { fileStore: request.store, path: request.path, errorName: cause.name });
    const kind = operation === 'uploadTarget' ? 'upload target' : 'download target';
    return new WaldeFilesEngineError(
      `File store "${request.store}": signing the ${kind} of "${request.path}" failed (${cause.name}): ${cause.message}.`,
      cause,
      { fileStore: request.store, path: request.path, operation, errorName: cause.name },
    );
  }

  private clientFor(module: S3PresignModule, session: FilesSignerSession): unknown {
    if (this.client === null || this.client.accessKeyId !== session.accessKeyId) {
      this.client = {
        accessKeyId: session.accessKeyId,
        client: new module.S3Client({
          credentials: {
            accessKeyId: session.accessKeyId,
            secretAccessKey: session.secretAccessKey,
            sessionToken: session.sessionToken,
            expiration: session.expiration,
          },
        }),
      };
    }
    return this.client.client;
  }
}
