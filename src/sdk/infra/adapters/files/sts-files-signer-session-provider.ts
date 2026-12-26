import { err, ok } from '@/std';
import type { Result } from '@/std';
import { WaldeConfigurationError, WaldeFilesEngineError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { filesSignerRoleName } from '@/sdk/domain/entities/resource-names';
import { FILES_LONGEST_TARGET_SECONDS } from '@/sdk/domain/ports/out/files-target-signer';
import type {
  FilesSignerSession,
  FilesSignerSessionRequest,
  IFilesSignerSessionProvider,
} from '@/sdk/domain/ports/out/files-target-signer';

/** How long a signer session lasts: 900 seconds, the shortest STS allows. */
export const FILES_SIGNER_SESSION_SECONDS = 900;
/** A session is reused while it outlives a new target by at least this margin. */
export const FILES_SIGNER_SESSION_MARGIN_SECONDS = 60;
/** The IAM path of every signer role. */
export const FILES_SIGNER_ROLE_PATH = '/walde/cloud-api/';
/** The name of every session the provider opens. */
export const FILES_SIGNER_SESSION_NAME = 'walde-files-signer';

/** The environment variables the provider reads: the platform writes the first two, a container's start the third, and Lambda the last. */
export const FILES_SIGNER_ENVIRONMENT = Object.freeze({
  siteId: 'WALDE_SITE_ID',
  accountId: 'WALDE_ACCOUNT_ID',
  accessId: 'WALDE_ACCESS_ID',
  functionName: 'AWS_LAMBDA_FUNCTION_NAME',
});

/** The STS client as the provider uses it. */
export interface StsFilesClient {
  send(command: unknown): Promise<unknown>;
}

/** The STS client class and the one command the provider issues. Structural, so a test can hand fakes in. */
export interface StsFilesClientModule {
  STSClient: new (config?: Record<string, unknown>) => StsFilesClient;
  AssumeRoleCommand: new (input: Record<string, unknown>) => unknown;
}

export type LoadStsFilesClientModule = () => Promise<StsFilesClientModule>;

let stsModulePromise: Promise<StsFilesClientModule> | null = null;

/** Load `@aws-sdk/client-sts` on the first download target, never at module load. */
export const loadStsFilesClientModule: LoadStsFilesClientModule = (): Promise<StsFilesClientModule> => {
  if (stsModulePromise === null) {
    stsModulePromise = (async (): Promise<StsFilesClientModule> => {
      const sts = await import('@aws-sdk/client-sts');
      return {
        STSClient: sts.STSClient as unknown as StsFilesClientModule['STSClient'],
        AssumeRoleCommand: sts.AssumeRoleCommand as unknown as StsFilesClientModule['AssumeRoleCommand'],
      };
    })();
  }
  return stsModulePromise;
};

export interface StsFilesSignerSessionProviderParams {
  readonly readEnvironment: (name: string) => string | undefined;
  readonly loadClientModule: LoadStsFilesClientModule;
  readonly now: () => Date;
}

interface AssumeRoleOutput {
  Credentials?: { AccessKeyId?: string; SecretAccessKey?: string; SessionToken?: string; Expiration?: Date };
}

function errorNameOf(error: unknown): string {
  if (typeof error === 'object' && error !== null && typeof (error as { name?: unknown }).name === 'string') {
    return (error as { name: string }).name;
  }
  return 'UnknownError';
}

/**
 * The session behind every download target of a task. It finds the task's
 * signer role without a network call: `CloudApiFilesSignerRole-<siteId>-<hash8>`
 * under `/walde/cloud-api/` in the account `WALDE_ACCOUNT_ID`, where `hash8`
 * is `WALDE_ACCESS_ID`, which a container receives because it has no function
 * name, or else the last eight characters of the Lambda's own name. It assumes the
 * role for 900 seconds and keeps the session while its expiration is at
 * least 660 seconds away (the longest target, an upload's 600, plus a
 * 60-second margin), so every target it signs outlives its lifetime;
 * otherwise it assumes again.
 * A new session logs `files.signer.session.assumed` at debug level; a
 * failure logs `files.signer.session.rejected` and resolves to
 * `WaldeFilesEngineError` (or `WaldeConfigurationError` for a missing
 * variable). It never falls back to the Lambda's own credentials.
 */
export class StsFilesSignerSessionProvider implements IFilesSignerSessionProvider {
  private current: FilesSignerSession | null = null;
  private pending: Promise<Result<FilesSignerSession, WaldeError>> | null = null;
  private clientPromise: Promise<{ client: StsFilesClient; module: StsFilesClientModule }> | null = null;

  constructor(private readonly params: StsFilesSignerSessionProviderParams) {}

  async session(request: FilesSignerSessionRequest): Promise<Result<FilesSignerSession, WaldeError>> {
    const current = this.current;
    if (current !== null && this.outlivesATarget(current)) {
      return ok(current);
    }
    if (this.pending === null) {
      this.pending = this.assume(request);
    }
    const pending = this.pending;
    try {
      return await pending;
    } finally {
      if (this.pending === pending) {
        this.pending = null;
      }
    }
  }

  private outlivesATarget(session: FilesSignerSession): boolean {
    const remainingMs = session.expiration.getTime() - this.params.now().getTime();
    return remainingMs >= (FILES_LONGEST_TARGET_SECONDS + FILES_SIGNER_SESSION_MARGIN_SECONDS) * 1000;
  }

  private async assume(request: FilesSignerSessionRequest): Promise<Result<FilesSignerSession, WaldeError>> {
    const role = this.role();
    if (role.isErr()) {
      const error = role.unwrapErr();
      request.logger.error('files.signer.session.rejected', { fileStore: request.store, path: request.path, errorName: error.name, error: error.message });
      return err(error);
    }
    const { roleName, roleArn } = role.unwrap();
    let output: AssumeRoleOutput;
    try {
      const { client, module } = await this.client();
      output = await client.send(new module.AssumeRoleCommand({
        RoleArn: roleArn,
        RoleSessionName: FILES_SIGNER_SESSION_NAME,
        DurationSeconds: FILES_SIGNER_SESSION_SECONDS,
      })) as AssumeRoleOutput;
    } catch (error) {
      const errorName = errorNameOf(error);
      request.logger.error('files.signer.session.rejected', { fileStore: request.store, path: request.path, roleName, errorName });
      const cause = error instanceof Error ? error : new Error(String(error));
      return err(new WaldeFilesEngineError(
        `File store "${request.store}": the signing session of ${request.operation === 'uploadTarget' ? 'an upload target' : 'a download target'} could not be opened, because assuming the role ${roleName} failed (${errorName}): ${cause.message}.`,
        cause,
        { fileStore: request.store, path: request.path, operation: request.operation, roleName, errorName },
      ));
    }
    const credentials = output.Credentials;
    if (credentials?.AccessKeyId === undefined || credentials.SecretAccessKey === undefined || credentials.SessionToken === undefined || credentials.Expiration === undefined) {
      request.logger.error('files.signer.session.rejected', { fileStore: request.store, path: request.path, roleName, errorName: 'MissingCredentials' });
      return err(new WaldeFilesEngineError(
        `File store "${request.store}": assuming the role ${roleName} answered no complete credentials.`,
        undefined,
        { fileStore: request.store, path: request.path, operation: request.operation, roleName, errorName: 'MissingCredentials' },
      ));
    }
    const session: FilesSignerSession = Object.freeze({
      roleName,
      accessKeyId: credentials.AccessKeyId,
      secretAccessKey: credentials.SecretAccessKey,
      sessionToken: credentials.SessionToken,
      expiration: new Date(credentials.Expiration),
    });
    this.current = session;
    request.logger.debug('files.signer.session.assumed', { roleName, expiration: session.expiration.toISOString() });
    return ok(session);
  }

  private role(): Result<{ roleName: string; roleArn: string }, WaldeConfigurationError> {
    const read = (name: string): string | undefined => {
      const value = this.params.readEnvironment(name)?.trim();
      return value === undefined || value === '' ? undefined : value;
    };
    const siteId = read(FILES_SIGNER_ENVIRONMENT.siteId);
    const accountId = read(FILES_SIGNER_ENVIRONMENT.accountId);
    const functionName = read(FILES_SIGNER_ENVIRONMENT.functionName);
    const accessId = read(FILES_SIGNER_ENVIRONMENT.accessId) ?? (functionName !== undefined && functionName.length >= 8 ? functionName.slice(-8) : undefined);
    const missing = ([
      siteId === undefined ? FILES_SIGNER_ENVIRONMENT.siteId : undefined,
      accountId === undefined ? FILES_SIGNER_ENVIRONMENT.accountId : undefined,
      accessId === undefined ? FILES_SIGNER_ENVIRONMENT.functionName : undefined,
    ] as (string | undefined)[]).filter((name): name is string => name !== undefined);
    if (missing.length > 0 || siteId === undefined || accountId === undefined || accessId === undefined) {
      return err(new WaldeConfigurationError(
        `${missing.join(', ')} ${missing.length === 1 ? 'is' : 'are'} not configured. A download target is signed by the task's signer role, which the SDK names from the site id, the account id and the Lambda's own name, all present in a deployed task Lambda.`,
        { environmentVariables: missing },
      ));
    }
    const roleName = filesSignerRoleName(siteId, accessId);
    return ok({ roleName, roleArn: `arn:aws:iam::${accountId}:role${FILES_SIGNER_ROLE_PATH}${roleName}` });
  }

  private async client(): Promise<{ client: StsFilesClient; module: StsFilesClientModule }> {
    if (this.clientPromise === null) {
      this.clientPromise = this.params.loadClientModule().then((module) => ({ client: new module.STSClient({}), module }));
    }
    return await this.clientPromise;
  }
}
