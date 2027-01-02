import { createHash } from 'crypto';
import { createServer } from 'http';
import type { Server } from 'http';
import type { AddressInfo } from 'net';

import { HeadObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { File, UiUploadCredentials } from '@/sdk/domain/entities';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import { WaldeNewerContentKeptError, WaldeSystemError } from '@/sdk/domain/errors';
import { UploadUiFromFolder } from '@/sdk/domain/interactors/ui/upload-ui-from-folder';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { UploadDeployArtifactsInput } from '@/sdk/domain/ports/out/deploy-bucket-uploader';
import { DeployBucketS3Uploader } from '@/sdk/infra/adapters/deploy-bucket-s3-uploader';
import { CONDITIONAL_PUT_RETRY_DELAYS_MS } from '@/sdk/infra/adapters/put-object-if';
import { AwsS3FilesRepo } from '@/sdk/infra/adapters/repositories/aws-s3-files-repo';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';

/**
 * A project's first deploy gives way to whatever was pushed to the site
 * (#2160). The bucket below answers the conditional writes as S3 does
 * (docs/testing/contract-s3.md), and `beforePut` lets a push land at any
 * moment of the first deploy.
 */
interface PutInput {
  Key: string;
  Body: Buffer | Uint8Array | string;
  IfMatch?: string;
  IfNoneMatch?: string;
  Metadata?: Record<string, string>;
}

interface HeadAnswer {
  readonly ETag: string;
  readonly Metadata: Record<string, string>;
}

function s3Error(status: number, name = 'S3ServiceException'): Error {
  return Object.assign(new Error(`S3 answered ${status}`), { name, $metadata: { httpStatusCode: status, attempts: 1 } });
}

const etagOf = (body: PutInput['Body']): string => createHash('md5').update(body).digest('hex');

class FakeBucket {
  readonly objects = new Map<string, string>();
  /** The user metadata of the objects that were put with some. S3 replaces it with the object. */
  readonly metadata = new Map<string, Record<string, string>>();
  beforePut: (key: string) => void = () => undefined;
  /** The answers S3 gives before it looks at the condition, one per write. */
  readonly failures: Error[] = [];

  constructor(private readonly canRead: boolean = true) {}

  /** What a push of somebody else does: it writes without a condition and without the starter's mark. */
  push(key: string, body: string): void {
    this.objects.set(key, body);
    this.metadata.delete(key);
  }

  private head(key: string): HeadAnswer {
    if (!this.canRead) {
      // A HEAD answer has no body, so the client knows the status alone.
      throw s3Error(403, 'Forbidden');
    }
    const current = this.objects.get(key);
    if (current === undefined) {
      throw s3Error(404, 'NotFound');
    }
    return { ETag: `"${etagOf(current)}"`, Metadata: { ...this.metadata.get(key) } };
  }

  readonly factory = {
    createS3Client: () => ({
      send: async (command: { input: PutInput }): Promise<{ ETag: string }> => {
        const { input } = command;
        if (command instanceof HeadObjectCommand) {
          return this.head(input.Key);
        }
        this.beforePut(input.Key);
        const failure = this.failures.shift();
        if (failure !== undefined) {
          throw failure;
        }
        const current = this.objects.get(input.Key);
        if (input.IfNoneMatch === '*' && current !== undefined) {
          throw s3Error(412);
        }
        if (input.IfMatch !== undefined) {
          if (!this.canRead) {
            throw s3Error(403, 'AccessDenied');
          }
          if (current === undefined) {
            throw s3Error(404);
          }
          if (`"${etagOf(current)}"` !== input.IfMatch) {
            throw s3Error(412);
          }
        }
        this.push(input.Key, Buffer.from(input.Body).toString('utf8'));
        if (input.Metadata !== undefined) {
          this.metadata.set(input.Key, input.Metadata);
        }
        return { ETag: `"${etagOf(input.Body)}"` };
      },
    }),
  };
}

const PLACEHOLDER = '<h1>Your Walde site is ready</h1>';
const OLDER_PLACEHOLDER = '<h1>Your site is ready</h1>';
const FIRST_DEPLOY = { placeholderEtags: [etagOf(PLACEHOLDER), etagOf(OLDER_PLACEHOLDER)] };
const STARTER = [
  new File('index.html', Buffer.from('starter page')),
  new File('assets/index-1.js', Buffer.from('starter script')),
  new File('favicon.svg', Buffer.from('starter icon')),
];

function uploadInto(bucket: { readonly factory: unknown }): UploadUiFromFolder {
  return new UploadUiFromFolder(
    { requestCredentials: async () => new UiUploadCredentials('a', 's', 't', new Date(Date.now() + 900_000), 'eu-central-1', 'site-1-ui') },
    { create: () => new AwsS3FilesRepo(bucket.factory as never) },
  );
}

/** Runs work that pauses between its writes, without the pauses. */
async function withoutPauses<T>(work: () => Promise<T>): Promise<T> {
  vi.useFakeTimers();
  try {
    const running = work();
    await vi.runAllTimersAsync();
    return await running;
  } finally {
    vi.useRealTimers();
  }
}

const INVALID_KEY = (): Error => s3Error(403, 'InvalidAccessKeyId');

describe('the UI of a first deploy', () => {
  it.each([PLACEHOLDER, OLDER_PLACEHOLDER])('replaces the placeholder page %s, with the page last', async (placeholder) => {
    const bucket = new FakeBucket();
    bucket.objects.set('index.html', placeholder);
    const order: string[] = [];
    bucket.beforePut = (key) => { order.push(key); };

    const result = await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY);

    expect(result.isOk()).toBe(true);
    expect(Object.fromEntries(bucket.objects)).toEqual({
      'index.html': 'starter page', 'assets/index-1.js': 'starter script', 'favicon.svg': 'starter icon',
    });
    expect(order.indexOf('index.html')).toBe(2);
  });

  it('publishes to a bucket without a page', async () => {
    const bucket = new FakeBucket();
    expect((await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY)).isOk()).toBe(true);
    expect(bucket.objects.get('index.html')).toBe('starter page');
  });

  it('keeps a page and a file that were pushed before it', async () => {
    const bucket = new FakeBucket();
    bucket.objects.set('index.html', 'pushed page');
    bucket.objects.set('favicon.svg', 'pushed icon');

    const result = await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY);

    expect(result.unwrapErr()).toBeInstanceOf(WaldeNewerContentKeptError);
    expect(bucket.objects.get('index.html')).toBe('pushed page');
    expect(bucket.objects.get('favicon.svg')).toBe('pushed icon');
  });

  it('keeps a page that is pushed while it uploads, at the last moment before its own', async () => {
    const bucket = new FakeBucket();
    bucket.objects.set('index.html', PLACEHOLDER);
    bucket.beforePut = (key) => {
      if (key === 'index.html') {
        bucket.objects.set('index.html', 'pushed page');
      }
    };

    const result = await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY);

    expect(result.unwrapErr()).toBeInstanceOf(WaldeNewerContentKeptError);
    expect(bucket.objects.get('index.html')).toBe('pushed page');
  });

  it('fails and keeps the page when the upload role may not read it, and says that it could not be checked', async () => {
    const bucket = new FakeBucket(false);
    bucket.objects.set('index.html', PLACEHOLDER);

    const error = (await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY)).unwrapErr();

    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error.message).toContain('could not be checked');
    expect(bucket.objects.get('index.html')).toBe(PLACEHOLDER);
  });

  it('publishes to a bucket without a page also when the upload role may not read', async () => {
    const bucket = new FakeBucket(false);
    expect((await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY)).isOk()).toBe(true);
  });

  it.each([['a 409', () => s3Error(409)], ['a key that S3 does not know yet', INVALID_KEY]])('sends the page again after %s', async (_case, failure) => {
    const bucket = new FakeBucket();
    bucket.objects.set('index.html', PLACEHOLDER);
    bucket.beforePut = (key) => {
      if (key === 'index.html') {
        bucket.beforePut = () => undefined;
        bucket.failures.push(failure());
      }
    };
    const result = await withoutPauses(async () => await uploadInto(bucket).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY));
    expect(result.isOk()).toBe(true);
    expect(bucket.objects.get('index.html')).toBe('starter page');
  });

  it.each([['a 409', () => s3Error(409)], ['a key that S3 does not know', INVALID_KEY]])('fails after the last repetition of %s, and never reads it as newer content', async (_case, failure) => {
    const bucket = new FakeBucket();
    bucket.objects.set('index.html', PLACEHOLDER);
    bucket.failures.push(...Array.from({ length: CONDITIONAL_PUT_RETRY_DELAYS_MS.length + 1 }, failure));
    const result = await withoutPauses(async () => await uploadInto(bucket).executeFirstDeploy({ files: [STARTER[0]], leftOut: [] }, 'site-1', FIRST_DEPLOY));
    expect(result.unwrapErr().message).toContain('index.html (S3 answered 4');
    expect(bucket.objects.get('index.html')).toBe(PLACEHOLDER);
  });

  it('is not in the way of a later normal deploy, which replaces every file', async () => {
    const bucket = new FakeBucket();
    bucket.objects.set('index.html', 'pushed page');
    bucket.objects.set('favicon.svg', 'pushed icon');
    expect((await uploadInto(bucket).execute({ files: STARTER, leftOut: [] }, 'site-1')).isOk()).toBe(true);
    expect(bucket.objects.get('index.html')).toBe('starter page');
    expect(bucket.objects.get('favicon.svg')).toBe('starter icon');
  });
});

const EMPTY_PUSH: UploadDeployArtifactsInput = {
  bundles: [], tasks: [], stores: [], userPools: [], caseCategories: [], tasksWithSiteEnvironment: new Set(),
  credentials: { accessKeyId: 'a', secretAccessKey: 's', sessionToken: 't', bucketName: 'site-1-deploy', region: 'eu-central-1', bundleEncodings: ['raw'] },
};

const MANIFEST = 'deploy-manifest.json';
const STARTER_COMMIT = { isStarter: true };
/** A first deploy of a commit that somebody pushed before it ran. */
const PUSHED_COMMIT = { isStarter: false };

/** A push of one task, whose bundle holds `code`. */
function pushOf(name: string, code: string): UploadDeployArtifactsInput {
  const bundle: CloudTaskBundle = {
    name, lambdaName: `site-1-${name}`, hash: `sha256:${code}`, bundle: bundleContentsOf(code), sharedLambda: false, sourceFilePaths: [], builtinImports: [],
  };
  return {
    ...EMPTY_PUSH,
    bundles: [bundle],
    tasks: [{
      name, kind: 'api', triggers: [{ kind: 'http-api', routeName: name }], permissions: [], auth: PUBLIC_CLOUD_API_AUTH_RULE,
      runtime: { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 },
    }],
  };
}

describe('the cloud code of a first deploy', () => {
  const send = async (bucket: FakeBucket, push: UploadDeployArtifactsInput) => await new DeployBucketS3Uploader(bucket.factory as never).upload(push);
  const upload = async (bucket: FakeBucket, firstDeploy?: UploadDeployArtifactsInput['firstDeploy']) =>
    await send(bucket, { ...EMPTY_PUSH, ...(firstDeploy !== undefined ? { firstDeploy } : {}) });
  const tasksOf = (bucket: FakeBucket): string[] =>
    (JSON.parse(bucket.objects.get(MANIFEST)!) as { tasks: Array<{ hash: string }> }).tasks.map(({ hash }) => hash);

  it('is uploaded when nothing was pushed', async () => {
    const bucket = new FakeBucket();
    await expect(upload(bucket, STARTER_COMMIT)).resolves.toEqual({ manifestEtag: expect.any(String) });
    expect(bucket.objects.has('deploy-manifest.json')).toBe(true);
  });

  it('leaves the manifest of cloud code pushed before it, up to the moment of its own write', async () => {
    const before = new FakeBucket();
    before.objects.set('deploy-manifest.json', 'pushed manifest');
    await expect(upload(before, STARTER_COMMIT)).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
    expect(before.objects.get('deploy-manifest.json')).toBe('pushed manifest');

    const meanwhile = new FakeBucket();
    meanwhile.beforePut = () => { meanwhile.objects.set('deploy-manifest.json', 'pushed manifest'); };
    await expect(upload(meanwhile, STARTER_COMMIT)).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
    expect(meanwhile.objects.get('deploy-manifest.json')).toBe('pushed manifest');
  });

  it('is replaced by a later normal push', async () => {
    const bucket = new FakeBucket();
    bucket.objects.set('deploy-manifest.json', 'first manifest');
    await upload(bucket);
    expect(bucket.objects.get('deploy-manifest.json')).not.toBe('first manifest');
  });

  describe('over what the starter of an earlier first deploy wrote (#2311)', () => {
    it.each([['the starter', STARTER_COMMIT], ['a pushed commit', PUSHED_COMMIT]])('a first deploy of %s replaces its bundles and its manifest', async (_case, firstDeploy) => {
      const bucket = new FakeBucket();
      await send(bucket, { ...pushOf('hello', 'the first starter'), firstDeploy: STARTER_COMMIT });

      const answer = await send(bucket, { ...pushOf('hello', 'the second starter'), firstDeploy });

      expect(bucket.objects.get('lambdas/hello/bundle.js')).toBe('the second starter');
      expect(tasksOf(bucket)).toEqual(['sha256:the second starter']);
      expect(answer.manifestEtag).toBe(`"${etagOf(bucket.objects.get(MANIFEST)!)}"`);
    });

    it('replaces the bundles of a starter whose deploy ended before its manifest', async () => {
      const bucket = new FakeBucket();
      await send(bucket, { ...pushOf('hello', 'the first starter'), firstDeploy: STARTER_COMMIT });
      bucket.objects.delete(MANIFEST);

      await send(bucket, { ...pushOf('hello', 'the second starter'), firstDeploy: STARTER_COMMIT });

      expect(tasksOf(bucket)).toEqual(['sha256:the second starter']);
    });

    it('keeps a push that replaced the starter, also one that brought the same bytes', async () => {
      const bucket = new FakeBucket();
      await send(bucket, { ...pushOf('hello', 'the starter'), firstDeploy: STARTER_COMMIT });
      await send(bucket, pushOf('hello', 'the starter'));
      const pushed = new Map(bucket.objects);

      await expect(send(bucket, { ...pushOf('hello', 'another starter'), firstDeploy: STARTER_COMMIT })).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
      expect(bucket.objects).toEqual(pushed);
    });

    it('keeps what a first deploy brought of a commit that somebody had pushed', async () => {
      const bucket = new FakeBucket();
      await send(bucket, { ...pushOf('orders', 'code of a person'), firstDeploy: PUSHED_COMMIT });
      const pushed = new Map(bucket.objects);

      await expect(upload(bucket, STARTER_COMMIT)).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
      expect(bucket.objects).toEqual(pushed);
    });

    it('keeps the bundle of a push that has not written its manifest yet, and leaves the manifest', async () => {
      const bucket = new FakeBucket();
      await send(bucket, { ...pushOf('hello', 'the first starter'), firstDeploy: STARTER_COMMIT });
      bucket.push('lambdas/hello/bundle.js', 'code of a person');

      await expect(send(bucket, { ...pushOf('hello', 'the second starter'), firstDeploy: STARTER_COMMIT })).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
      expect(bucket.objects.get('lambdas/hello/bundle.js')).toBe('code of a person');
      expect(tasksOf(bucket)).toEqual(['sha256:the first starter']);
    });

    it('keeps a manifest that is pushed after it recognised the starter\'s, at the last moment before its own', async () => {
      const bucket = new FakeBucket();
      await upload(bucket, STARTER_COMMIT);
      let writes = 0;
      bucket.beforePut = () => {
        writes += 1;
        if (writes === 2) {
          bucket.push(MANIFEST, 'pushed manifest');
        }
      };

      await expect(upload(bucket, STARTER_COMMIT)).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
      expect(writes).toBe(2);
      expect(bucket.objects.get(MANIFEST)).toBe('pushed manifest');
    });

    it('goes on when another first deploy of the site writes the starter between its two requests', async () => {
      const bucket = new FakeBucket();
      await upload(bucket, STARTER_COMMIT);
      const mark = bucket.metadata.get(MANIFEST)!;
      let writes = 0;
      bucket.beforePut = () => {
        writes += 1;
        if (writes === 2) {
          bucket.push(MANIFEST, 'the manifest of the other first deploy');
          bucket.metadata.set(MANIFEST, mark);
        }
      };

      await expect(upload(bucket, STARTER_COMMIT)).resolves.toEqual({ manifestEtag: expect.any(String) });
      expect(tasksOf(bucket)).toEqual([]);
    });

    it('keeps everything when the upload role may not read, as on a site that was not reprovisioned yet', async () => {
      const bucket = new FakeBucket(false);
      await send(bucket, { ...pushOf('hello', 'the first starter'), firstDeploy: STARTER_COMMIT });
      const first = new Map(bucket.objects);

      await expect(send(bucket, { ...pushOf('hello', 'the second starter'), firstDeploy: STARTER_COMMIT })).rejects.toBeInstanceOf(WaldeNewerContentKeptError);
      expect(bucket.objects).toEqual(first);
    });

    it('fails when S3 cannot say whose the object is, and replaces nothing', async () => {
      const bucket = new FakeBucket();
      await upload(bucket, STARTER_COMMIT);
      const first = new Map(bucket.objects);
      const { send: answer } = bucket.factory.createS3Client();
      const factory = {
        createS3Client: () => ({
          send: async (command: never) => {
            if ((command as unknown) instanceof HeadObjectCommand) {
              throw s3Error(503, 'SlowDown');
            }
            return await answer(command);
          },
        }),
      };

      await expect(new DeployBucketS3Uploader(factory as never).upload({ ...EMPTY_PUSH, firstDeploy: STARTER_COMMIT })).rejects.toThrow('S3 answered 503');
      expect(bucket.objects).toEqual(first);
    });

    it('marks nothing that any other push writes', async () => {
      const bucket = new FakeBucket();
      await send(bucket, pushOf('hello', 'code of a person'));
      await send(bucket, { ...pushOf('orders', 'code of a person'), firstDeploy: undefined });
      expect(bucket.metadata.size).toBe(0);
    });
  });
});

/** The header in which S3 takes and gives back the starter's mark. */
const ORIGIN_HEADER = 'x-amz-meta-walde-origin';

/**
 * The real S3 client against a server that stores the object and drops the
 * connection before it answers, once for each key named in `losing`. The
 * client sends such a request again by itself.
 */
describe('a write whose answer is lost', () => {
  const objects = new Map<string, string>();
  const origins = new Map<string, string>();
  /** Whether the upload role may read the bucket. */
  let canRead = true;
  const losing = new Set<string>();
  /** Runs once the answer of a key is lost, before the client asks again. */
  let afterLoss: () => void = () => undefined;
  let server: Server;
  let factory: { createS3Client: () => S3Client };

  beforeEach(async () => {
    objects.clear();
    origins.clear();
    canRead = true;
    losing.clear();
    afterLoss = () => undefined;
    server = createServer((request, response) => {
      const chunks: Buffer[] = [];
      request.on('data', (chunk: Buffer) => chunks.push(chunk));
      request.on('end', () => {
        const key = new URL(request.url ?? '/', 'http://s3').pathname.split('/').slice(2).join('/');
        const current = objects.get(key);
        const { 'if-match': ifMatch, 'if-none-match': ifNoneMatch, [ORIGIN_HEADER]: origin } = request.headers;
        if (request.method === 'HEAD') {
          const kept = origins.get(key);
          response.writeHead(!canRead ? 403 : current === undefined ? 404 : 200, {
            ...(canRead && current !== undefined ? { ETag: `"${etagOf(current)}"` } : {}),
            ...(canRead && kept !== undefined ? { [ORIGIN_HEADER]: kept } : {}),
          });
          response.end();
          return;
        }
        if ((ifNoneMatch === '*' && current !== undefined) || (ifMatch !== undefined && (current === undefined || ifMatch !== `"${etagOf(current)}"`))) {
          response.writeHead(412, { 'Content-Type': 'application/xml' });
          response.end('<Error><Code>PreconditionFailed</Code><Message>At least one of the pre-conditions you specified did not hold</Message></Error>');
          return;
        }
        const body = Buffer.concat(chunks).toString('utf8');
        objects.set(key, body);
        origins.delete(key);
        if (typeof origin === 'string') {
          origins.set(key, origin);
        }
        if (losing.delete(key)) {
          afterLoss();
          request.socket.destroy();
          return;
        }
        response.writeHead(200, { ETag: `"${etagOf(body)}"` });
        response.end();
      });
    });
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve); });
    const { port } = server.address() as AddressInfo;
    factory = {
      createS3Client: () => new S3Client({
        region: 'eu-central-1',
        endpoint: `http://127.0.0.1:${port}`,
        forcePathStyle: true,
        requestChecksumCalculation: 'WHEN_REQUIRED',
        credentials: { accessKeyId: 'a', secretAccessKey: 's' },
      }),
    };
  });

  afterEach(async () => {
    server.closeAllConnections();
    await new Promise((resolve) => { server.close(resolve); });
  });

  it.each([['over the placeholder', PLACEHOLDER], ['where no page exists', undefined]])('counts the page %s as published', async (_case, page) => {
    if (page !== undefined) {
      objects.set('index.html', page);
    }
    losing.add('index.html');

    expect((await uploadInto({ factory }).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY)).isOk()).toBe(true);
    expect(objects.get('index.html')).toBe('starter page');
  });

  it('keeps a page that was pushed between the two requests', async () => {
    objects.set('index.html', PLACEHOLDER);
    losing.add('index.html');
    afterLoss = () => { objects.set('index.html', 'pushed page'); };

    const result = await uploadInto({ factory }).executeFirstDeploy({ files: STARTER, leftOut: [] }, 'site-1', FIRST_DEPLOY);

    expect(result.unwrapErr()).toBeInstanceOf(WaldeNewerContentKeptError);
    expect(objects.get('index.html')).toBe('pushed page');
  });

  const pushManifest = async (isStarter: boolean): Promise<unknown> => {
    losing.add('deploy-manifest.json');
    try {
      return await new DeployBucketS3Uploader(factory as never).upload({ ...EMPTY_PUSH, firstDeploy: { isStarter } });
    } catch (error) {
      return error;
    }
  };

  it('counts the manifest of the starter as uploaded, because its mark tells it (#2311)', async () => {
    expect(await pushManifest(true)).toEqual({ manifestEtag: `"${etagOf(objects.get('deploy-manifest.json')!)}"` });
  });

  it('keeps a manifest that was pushed between the two requests', async () => {
    afterLoss = () => {
      objects.set('deploy-manifest.json', 'pushed manifest');
      origins.delete('deploy-manifest.json');
    };
    expect(await pushManifest(true)).toBeInstanceOf(WaldeNewerContentKeptError);
    expect(objects.get('deploy-manifest.json')).toBe('pushed manifest');
  });

  it.each([
    ['the role may not read', true, false],
    ['the commit is not the starter, so its manifest has no mark', false, true],
  ])('fails the push of the manifest when nothing tells whose manifest the site has: %s', async (_case, isStarter, isReadable) => {
    canRead = isReadable;
    const error = await pushManifest(isStarter);
    expect(error).toBeInstanceOf(WaldeSystemError);
    expect(error).not.toBeInstanceOf(WaldeNewerContentKeptError);
    expect((error as Error).message).toContain('unknown whether');
  });
});
