import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { filesBucketName } from '@/sdk/domain/entities/resource-names';
import type { IFilesEngine, IFilesEngineFactory } from '@/sdk/domain/ports/out/files-engine';
import { S3FilesEngine } from './s3-files-engine';
import type { S3FilesClient, S3FilesCommands } from './s3-files-engine';

/** The environment variable the deploy writes into every task Lambda: the site id, which names the files bucket. */
export const FILES_SITE_ID_ENVIRONMENT_VARIABLE = 'WALDE_SITE_ID';

/** The S3 client class and the commands the engine issues. Structural, so a test can hand a stub module in. */
export interface S3FilesClientModule extends S3FilesCommands {
  S3Client: new (config?: Record<string, unknown>) => S3FilesClient;
}

export type LoadS3FilesClientModule = () => Promise<S3FilesClientModule>;

let clientModulePromise: Promise<S3FilesClientModule> | null = null;

/**
 * Load `@aws-sdk/client-s3`. The SDK's entry never imports it statically:
 * the first file store operation that resolves pays for it, so a Lambda
 * that never touches a file never loads it. The promise is cached at
 * module level, so every factory of the process shares one load.
 */
export const loadS3FilesClientModule: LoadS3FilesClientModule = (): Promise<S3FilesClientModule> => {
  if (clientModulePromise === null) {
    clientModulePromise = (async (): Promise<S3FilesClientModule> => {
      const s3 = await import('@aws-sdk/client-s3');
      return {
        S3Client: s3.S3Client as unknown as S3FilesClientModule['S3Client'],
        PutObjectCommand: s3.PutObjectCommand as unknown as S3FilesCommands['PutObjectCommand'],
        HeadObjectCommand: s3.HeadObjectCommand as unknown as S3FilesCommands['HeadObjectCommand'],
        GetObjectCommand: s3.GetObjectCommand as unknown as S3FilesCommands['GetObjectCommand'],
        DeleteObjectCommand: s3.DeleteObjectCommand as unknown as S3FilesCommands['DeleteObjectCommand'],
        ListObjectsV2Command: s3.ListObjectsV2Command as unknown as S3FilesCommands['ListObjectsV2Command'],
      };
    })();
  }
  return clientModulePromise;
};

export interface S3FilesEngineFactoryParams {
  /** The site id the deploy path injected, or nothing outside a deployed Lambda. */
  readonly readSiteId: () => string | undefined;
  readonly loadClientModule: LoadS3FilesClientModule;
  readonly now: () => Date;
}

/**
 * The production factory: one engine per process over the site's files
 * bucket, `<siteId>-files`. The site id is read when an engine is
 * requested, inside the Lambda, and a missing or empty value resolves to
 * the configuration error that names the variable.
 */
export class S3FilesEngineFactory implements IFilesEngineFactory {
  private enginePromise: Promise<S3FilesEngine> | null = null;
  private engineBucket: string | null = null;

  constructor(private readonly params: S3FilesEngineFactoryParams) {}

  async engine(): Promise<Result<IFilesEngine, WaldeError>> {
    const siteId = this.params.readSiteId()?.trim();
    if (siteId === undefined || siteId === '') {
      return err(new WaldeConfigurationError(
        `${FILES_SITE_ID_ENVIRONMENT_VARIABLE} is not configured. A file store derives the name of its bucket from the site id, which the deploy path injects into every user Cloud Lambda.`,
        { environmentVariable: FILES_SITE_ID_ENVIRONMENT_VARIABLE },
      ));
    }
    const bucket = filesBucketName(siteId);
    if (this.enginePromise === null || this.engineBucket !== bucket) {
      this.engineBucket = bucket;
      this.enginePromise = this.params.loadClientModule().then((module): S3FilesEngine => new S3FilesEngine({
        client: new module.S3Client({}),
        commands: module,
        bucket,
        now: this.params.now,
      }));
    }
    return ok(await this.enginePromise);
  }
}
