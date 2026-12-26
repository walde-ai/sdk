import { describe, expect, it } from 'vitest';

import { ok } from '@/std';
import { WaldeConfigurationError, WaldeFilesEngineError } from '@/sdk/domain/errors';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { FilesSignerSession } from '@/sdk/domain/ports/out/files-target-signer';
import { StsFilesSignerSessionProvider } from '../sts-files-signer-session-provider';
import type { StsFilesClientModule } from '../sts-files-signer-session-provider';
import { S3FilesTargetSigner } from '../s3-files-target-signer';
import type { S3PresignModule, S3PresignedPostModule } from '../s3-files-target-signer';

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

const ENVIRONMENT: Readonly<Record<string, string>> = {
  WALDE_SITE_ID: 'site-1',
  WALDE_ACCOUNT_ID: '123456789012',
  AWS_LAMBDA_FUNCTION_NAME: 'WaldeCloudTask-site-1-a1b2c3d4',
};

interface Clock {
  at: Date;
}

function providerOf(params: {
  clock: Clock;
  environment?: Readonly<Record<string, string>>;
  assume?: (input: Record<string, unknown>) => unknown;
}): { provider: StsFilesSignerSessionProvider; assumed: Record<string, unknown>[] } {
  const assumed: Record<string, unknown>[] = [];
  const assume = params.assume ?? ((): unknown => ({
    Credentials: {
      AccessKeyId: `AKIA${assumed.length}`,
      SecretAccessKey: 'secret',
      SessionToken: 'token',
      Expiration: new Date(params.clock.at.getTime() + 900_000),
    },
  }));
  const module: StsFilesClientModule = {
    STSClient: class {
      async send(command: unknown): Promise<unknown> {
        const input = (command as { input: Record<string, unknown> }).input;
        assumed.push(input);
        return assume(input);
      }
    },
    AssumeRoleCommand: class {
      constructor(readonly input: Record<string, unknown>) {}
    },
  };
  const environment = params.environment ?? ENVIRONMENT;
  const provider = new StsFilesSignerSessionProvider({
    readEnvironment: (name) => environment[name],
    loadClientModule: async () => module,
    now: () => params.clock.at,
  });
  return { provider, assumed };
}

const REQUEST_LINES: LoggedLine[] = [];
const REQUEST = { store: 'contract-scans', path: 'a.pdf', operation: 'downloadTarget' as const, logger: recordingLogger(REQUEST_LINES) };

describe('StsFilesSignerSessionProvider', () => {
  it('names the role from WALDE_ACCESS_ID, which a container has in place of a function name', async () => {
    const clock = { at: new Date('2026-12-18T10:00:00.000Z') };
    const site = { WALDE_SITE_ID: 'site-1', WALDE_ACCOUNT_ID: '123456789012', WALDE_ACCESS_ID: 'deadbeef' };
    for (const environment of [site, { ...ENVIRONMENT, ...site }]) {
      const { provider, assumed } = providerOf({ clock, environment });
      await provider.session(REQUEST);
      expect(assumed[0]?.RoleArn).toBe('arn:aws:iam::123456789012:role/walde/cloud-api/CloudApiFilesSignerRole-site-1-deadbeef');
    }
  });

  it('assumes the task signer role for 900 seconds under /walde/cloud-api/, named from the site and the last eight characters of the Lambda', async () => {
    const clock = { at: new Date('2026-12-18T10:00:00.000Z') };
    const { provider, assumed } = providerOf({ clock });
    const lines: LoggedLine[] = [];
    const session = (await provider.session({ ...REQUEST, logger: recordingLogger(lines) })).unwrap();
    expect(assumed).toEqual([{
      RoleArn: 'arn:aws:iam::123456789012:role/walde/cloud-api/CloudApiFilesSignerRole-site-1-a1b2c3d4',
      RoleSessionName: 'walde-files-signer',
      DurationSeconds: 900,
    }]);
    expect(session.roleName).toBe('CloudApiFilesSignerRole-site-1-a1b2c3d4');
    expect(lines).toEqual([{
      level: 'debug',
      message: 'files.signer.session.assumed',
      fields: { roleName: 'CloudApiFilesSignerRole-site-1-a1b2c3d4', expiration: '2026-12-18T10:15:00.000Z' },
    }]);
  });

  it('reuses the session while at least 660 seconds remain, the longest target plus a minute, and assumes again below that', async () => {
    const clock = { at: new Date('2026-12-18T10:00:00.000Z') };
    const { provider, assumed } = providerOf({ clock });
    const first = (await provider.session(REQUEST)).unwrap();
    clock.at = new Date('2026-12-18T10:04:00.000Z');
    expect((await provider.session(REQUEST)).unwrap()).toBe(first);
    expect(assumed).toHaveLength(1);
    clock.at = new Date('2026-12-18T10:04:00.001Z');
    expect((await provider.session(REQUEST)).unwrap()).not.toBe(first);
    expect(assumed).toHaveLength(2);
  });

  it('shares one assume between concurrent requests', async () => {
    const clock = { at: new Date('2026-12-18T10:00:00.000Z') };
    const { provider, assumed } = providerOf({ clock });
    const [first, second] = await Promise.all([provider.session(REQUEST), provider.session(REQUEST)]);
    expect(first.unwrap()).toBe(second.unwrap());
    expect(assumed).toHaveLength(1);
  });

  it('refuses with a configuration error naming every missing variable, logging the rejection', async () => {
    const lines: LoggedLine[] = [];
    const { provider, assumed } = providerOf({ clock: { at: new Date() }, environment: { WALDE_SITE_ID: 'site-1' } });
    const refused = (await provider.session({ ...REQUEST, logger: recordingLogger(lines) })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeConfigurationError);
    expect(refused.message).toContain('WALDE_ACCOUNT_ID, AWS_LAMBDA_FUNCTION_NAME are not configured');
    expect(assumed).toHaveLength(0);
    expect(lines.map((line) => [line.level, line.message])).toEqual([['error', 'files.signer.session.rejected']]);
  });

  it('refuses with an engine error when the assume fails, never falling back to the Lambda credentials', async () => {
    const lines: LoggedLine[] = [];
    const denied = new Error('not authorized');
    denied.name = 'AccessDenied';
    const { provider } = providerOf({ clock: { at: new Date() }, assume: () => { throw denied; } });
    const refused = (await provider.session({ ...REQUEST, logger: recordingLogger(lines) })).unwrapErr();
    expect(refused).toBeInstanceOf(WaldeFilesEngineError);
    expect(refused.message).toContain('CloudApiFilesSignerRole-site-1-a1b2c3d4 failed (AccessDenied)');
    expect(lines).toEqual([{
      level: 'error',
      message: 'files.signer.session.rejected',
      fields: { fileStore: 'contract-scans', path: 'a.pdf', roleName: 'CloudApiFilesSignerRole-site-1-a1b2c3d4', errorName: 'AccessDenied' },
    }]);
  });
});

describe('S3FilesTargetSigner', () => {
  const SESSION: FilesSignerSession = {
    roleName: 'CloudApiFilesSignerRole-site-1-a1b2c3d4',
    accessKeyId: 'AKIA1',
    secretAccessKey: 'secret',
    sessionToken: 'token',
    expiration: new Date('2026-12-18T10:15:00.000Z'),
  };

  it('presigns a GetObject of the one key in the site files bucket for 300 seconds, on the session credentials', async () => {
    const clients: Record<string, unknown>[] = [];
    const signed: { command: Record<string, unknown>; expiresIn: number }[] = [];
    const module: S3PresignModule = {
      S3Client: class {
        constructor(config: Record<string, unknown>) {
          clients.push(config);
        }
      },
      GetObjectCommand: class {
        constructor(readonly input: Record<string, unknown>) {}
      },
      getSignedUrl: async (_client, command, options) => {
        signed.push({ command: (command as { input: Record<string, unknown> }).input, expiresIn: options.expiresIn });
        return 'https://site-1-files.s3.amazonaws.com/private/contract-scans/a.pdf?X-Amz-Signature=x';
      },
    };
    const signer = new S3FilesTargetSigner({
      sessions: { session: async () => ok(SESSION) },
      readEnvironment: (name) => ENVIRONMENT[name],
      loadPresignModule: async () => module,
      loadPresignedPostModule: async () => { throw new Error('a download target loads no presigned-post module'); },
      now: () => new Date('2026-12-18T10:00:00.500Z'),
    });
    const request = { store: 'contract-scans', prefix: 'private/contract-scans/', path: 'a.pdf', logger: recordingLogger([]) };
    const target = (await signer.sign(request)).unwrap();
    await signer.sign(request);
    expect(target).toEqual({ url: 'https://site-1-files.s3.amazonaws.com/private/contract-scans/a.pdf?X-Amz-Signature=x', expiresAt: '2026-12-18T10:05:00.500Z' });
    expect(signed[0]).toEqual({ command: { Bucket: 'site-1-files', Key: 'private/contract-scans/a.pdf' }, expiresIn: 300 });
    expect(clients).toHaveLength(1);
    expect(clients[0]).toEqual({ credentials: { accessKeyId: 'AKIA1', secretAccessKey: 'secret', sessionToken: 'token', expiration: SESSION.expiration } });
  });

  it('signs a POST policy for 600 seconds pinning the key, the exact content type, 1 to maxSizeBytes bytes and a 204 answer', async () => {
    const sessions: string[] = [];
    const posted: Record<string, unknown>[] = [];
    const postModule: S3PresignedPostModule = {
      createPresignedPost: async (_client, options) => {
        posted.push(options as unknown as Record<string, unknown>);
        return { url: 'https://site-1-files.s3.amazonaws.com/', fields: { key: options.Key, ...options.Fields, Policy: 'p', 'X-Amz-Signature': 's' } };
      },
    };
    const signer = new S3FilesTargetSigner({
      sessions: { session: async (request) => { sessions.push(request.operation); return ok(SESSION); } },
      readEnvironment: (name) => ENVIRONMENT[name],
      loadPresignModule: async () => ({ S3Client: class {}, GetObjectCommand: class {}, getSignedUrl: async () => '' }) as unknown as S3PresignModule,
      loadPresignedPostModule: async () => postModule,
      now: () => new Date('2026-12-18T10:00:00.500Z'),
    });
    const target = (await signer.uploadTarget({
      store: 'avatars',
      prefix: 'public/avatars/',
      path: 'u/1.png',
      contentType: 'image/png',
      maxSizeBytes: 2048,
      logger: recordingLogger([]),
    })).unwrap();
    expect(posted).toEqual([{
      Bucket: 'site-1-files',
      Key: 'public/avatars/u/1.png',
      Conditions: [['content-length-range', 1, 2048]],
      Fields: { 'Content-Type': 'image/png', success_action_status: '204' },
      Expires: 600,
    }]);
    expect(sessions).toEqual(['uploadTarget']);
    expect(target.url).toBe('https://site-1-files.s3.amazonaws.com/');
    expect(target.fields).toEqual({ key: 'public/avatars/u/1.png', 'Content-Type': 'image/png', success_action_status: '204', Policy: 'p', 'X-Amz-Signature': 's' });
    expect(Object.isFrozen(target.fields)).toBe(true);
    expect(target.expiresAt).toBe('2026-12-18T10:10:00.500Z');
  });
});
