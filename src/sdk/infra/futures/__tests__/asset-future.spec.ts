import { describe, it, expect, vi } from 'vitest';

import type { Result } from '@/std';
import { none, some } from '@/std';
import { AssetFuture } from '../asset-future';
import { SiteFuture } from '../site-future';
import { ContentFuture } from '../content-future';
import { Site, SiteState } from '@/sdk/domain/entities';
import { WaldeConfigurationError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import type { AssetUploadCredentialsRepo } from '@/sdk/domain/ports/out/asset-upload-credentials-repo';
import type { AssetS3FilesRepoFactory } from '@/sdk/domain/interactors/asset/upload-asset-from-folder';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

type MockResult<T> = { isErr: () => boolean; isOk: () => boolean; value: T; error: unknown };

function ok<T>(value: T): MockResult<T> {
  return { isErr: () => false, isOk: () => true, value, error: undefined };
}

function err<T = never>(error: unknown): MockResult<T> {
  return { isErr: () => true, isOk: () => false, value: undefined as never, error };
}

import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

function tempFile(name: string, content: string): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sdk-asset-future-'));
  const filePath = path.join(dir, name);
  fs.writeFileSync(filePath, content);
  return filePath;
}

const SITE_ID = 'site-1';
const SITE_ORIGIN = 'https://site.example';
const PDF_KEY = 'cataloghi/vq/listino-2026.pdf';

function servedSite(): Site {
  // The trailing slash is the site record's form: the origin is normalized before an address is built on it.
  return new Site(SITE_ID, 'Site', SiteState.UPDATED, undefined, some(`${SITE_ORIGIN}/`));
}

function makeDeps(overrides: { uploadFile?: (file: { path: string }) => Promise<void>; site?: Site; siteReadError?: Error } = {}) {
  const events: Array<{ siteId: string; events: unknown[] }> = [];
  const uploadedFiles: Array<{ key: string; size: number }> = [];
  const credentialsRequests: string[] = [];
  const siteReads: string[] = [];
  const deps = {
    events,
    credentials: { accessKey: 'a', secretKey: 's', sessionToken: 't', region: 'r', bucketName: 'b', isValid: () => true },
    assetUploadCredentialsRepo: {
      requestCredentials: async (siteId: string) => {
        credentialsRequests.push(siteId);
        return deps.credentials;
      },
    },
    s3AssetFilesRepoFactory: {
      create: (_siteId: string) => ({
        uploadFile: overrides.uploadFile ?? (async (file: { path: string; content: Buffer }) => {
          uploadedFiles.push({ key: file.path, size: file.content.length });
        }),
      }),
    },
    assetEventRepo: {
      postEvents: async (siteId: string, posted: unknown[]) => {
        events.push({ siteId, events: posted });
      },
    },
    sitesRepo: {
      get: async (siteId: string) => {
        siteReads.push(siteId);
        if (overrides.siteReadError !== undefined) {
          throw overrides.siteReadError;
        }
        return overrides.site ?? servedSite();
      },
    },
    uploadedFiles,
    credentialsRequests,
    siteReads,
  };
  return deps;
}

function siteChain(deps: ReturnType<typeof makeDeps>, key: string) {
  const parent: any = {
    getConfig: () => { throw new Error('not used'); },
    assetUploadCredentialsRepo: deps.assetUploadCredentialsRepo,
    s3AssetFilesRepoFactory: deps.s3AssetFilesRepoFactory,
    assetEventRepo: deps.assetEventRepo,
  };
  return new AssetFuture({
    parent,
    siteId: SITE_ID,
    assetKey: key,
    sitesRepo: deps.sitesRepo as unknown as SiteRepository,
    assetUploadCredentialsRepo: deps.assetUploadCredentialsRepo as unknown as AssetUploadCredentialsRepo,
    s3AssetFilesRepoFactory: deps.s3AssetFilesRepoFactory as unknown as AssetS3FilesRepoFactory,
    assetEventRepo: deps.assetEventRepo,
  });
}

/** The error side of a result the test asserts to be an error. */
function errorOf<T, E>(result: Result<T, E>): E {
  if (result.isOk()) {
    throw new Error('Expected the result to be an error');
  }
  return result.error;
}

describe('AssetFuture (widened, issue #1349)', () => {
  it('upload posts the manifest create event after the byte PUT succeeds', async () => {
    const deps = makeDeps();
    const filePath = tempFile('hero-1.jpg', 'jpeg-bytes');

    const result = await siteChain(deps, 'hero-1.jpg').upload({ path: filePath }).resolve();

    expect(result.isOk()).toBe(true);
    expect(deps.uploadedFiles).toEqual([{ key: 'hero-1.jpg', size: 10 }]);
    expect(deps.events).toEqual([{ siteId: 'site-1', events: [{ op: 'create', payload: { key: 'hero-1.jpg' } }] }]);
  });

  it('upload posts no manifest event when the byte PUT fails', async () => {
    const deps = makeDeps({
      uploadFile: async () => {
        throw new Error('PUT failed');
      },
    });
    const filePath = tempFile('hero-1.jpg', 'x');

    const result = await siteChain(deps, 'hero-1.jpg').upload({ path: filePath }).resolve();

    expect(result.isErr()).toBe(true);
    expect(deps.events).toEqual([]);
  });

  it('delete posts the delete manifest event', async () => {
    const deps = makeDeps();
    const result = await siteChain(deps, 'hero-1.jpg').delete().resolve();
    expect(result.isOk()).toBe(true);
    expect(deps.events).toEqual([{ siteId: 'site-1', events: [{ op: 'delete', payload: { key: 'hero-1.jpg' } }] }]);
  });

  it('rename posts the rename manifest event', async () => {
    const deps = makeDeps();
    const result = await siteChain(deps, 'hero-1.jpg').rename({ to: 'hero-albero.jpg' }).resolve();
    expect(result.isOk()).toBe(true);
    expect(deps.events).toEqual([
      { siteId: 'site-1', events: [{ op: 'rename', payload: { oldKey: 'hero-1.jpg', newKey: 'hero-albero.jpg' } }] },
    ]);
  });

  it('resolving without an operation is a usage error', async () => {
    const deps = makeDeps();
    const result = await siteChain(deps, 'hero-1.jpg').resolve();
    expect(errorOf(result).message).toContain('No asset operation specified');
  });
});

describe('AssetFuture preview renditions (spec issues/2026-12-03-pdf-preview-auto-generation)', () => {
  const renditions = [
    { box: '240x240', url: `${SITE_ORIGIN}/_walde/assets/${PDF_KEY}.preview-240x240.jpg` },
    { box: '720x720', url: `${SITE_ORIGIN}/_walde/assets/${PDF_KEY}.preview-720x720.jpg` },
    { box: '1200x1200', url: `${SITE_ORIGIN}/_walde/assets/${PDF_KEY}.preview-1200x1200.jpg` },
  ];

  it('previews() reads the site once and lists every rendition on its origin, ascending', async () => {
    const deps = makeDeps();

    const result = await siteChain(deps, PDF_KEY).previews().resolve();

    expect(result.unwrap()).toEqual({ renditions });
    expect(deps.siteReads).toEqual([SITE_ID]);
  });

  it('preview({ box }) reads the site once and answers the box on the origin', async () => {
    const deps = makeDeps();

    const result = await siteChain(deps, PDF_KEY).preview({ box: '720x720' }).resolve();

    expect(result.unwrap()).toEqual({ box: '720x720', url: `${SITE_ORIGIN}/_walde/assets/${PDF_KEY}.preview-720x720.jpg` });
    expect(deps.siteReads).toEqual([SITE_ID]);
  });

  it('does not read the site for an asset that is not a PDF', async () => {
    const deps = makeDeps();

    const previews = await siteChain(deps, 'images/logo.png').previews().resolve();
    const preview = await siteChain(deps, 'images/logo.png').preview({ box: '240x240' }).resolve();

    expect(previews.unwrap()).toEqual({ renditions: [] });
    expect(errorOf(preview)).toBeInstanceOf(WaldeConfigurationError);
    expect(deps.siteReads).toEqual([]);
  });

  it('answers a WaldeConfigurationError for a site without a served origin, naming the site', async () => {
    const deps = makeDeps({ site: new Site(SITE_ID, 'Site', SiteState.UPDATE_REQUESTED, undefined, none()) });

    const previews = await siteChain(deps, PDF_KEY).previews().resolve();
    const preview = await siteChain(deps, PDF_KEY).preview({ box: '240x240' }).resolve();

    expect(errorOf(previews)).toBeInstanceOf(WaldeConfigurationError);
    expect(errorOf(preview).message).toBe("Site 'site-1' has no served origin yet");
  });

  it('answers a failed site read as its error, without rejecting and without posting an asset event', async () => {
    const deps = makeDeps({ siteReadError: new Error('GET /v1/sites/site-1 failed') });

    const result = await siteChain(deps, PDF_KEY).preview({ box: '240x240' }).resolve();

    expect(errorOf(result).message).toBe('GET /v1/sites/site-1 failed');
    expect(deps.events).toEqual([]);
  });

  it('reads the site once per resolve, never caching it across resolves', async () => {
    const deps = makeDeps();

    await siteChain(deps, PDF_KEY).previews().resolve();
    await siteChain(deps, PDF_KEY).previews().resolve();

    expect(deps.siteReads).toEqual([SITE_ID, SITE_ID]);
  });

  it('is reached through the site chain, which hands the asset chain the sitesRepo it holds', async () => {
    const deps = makeDeps();
    const parent: any = {
      assetUploadCredentialsRepo: deps.assetUploadCredentialsRepo,
      s3AssetFilesRepoFactory: deps.s3AssetFilesRepoFactory,
      assetEventRepo: deps.assetEventRepo,
    };

    const result = await new SiteFuture({ parent, sitesRepo: deps.sitesRepo as unknown as SiteRepository, siteId: SITE_ID })
      .asset({ key: PDF_KEY })
      .preview({ box: '1200x1200' })
      .resolve();

    expect(result.unwrap()).toEqual(renditions[2]);
    expect(deps.siteReads).toEqual([SITE_ID]);
  });

  it('keeps the mutation operations free of site reads', async () => {
    const deps = makeDeps();

    await siteChain(deps, 'hero-1.jpg').delete().resolve();

    expect(deps.siteReads).toEqual([]);
  });
});

describe('ContentFuture inline publish mode (issue #1349)', () => {
  function contentRepo(existingContents: Array<{ id: string; key: string }>) {
    const publishCalls: unknown[] = [];
    return {
      publishCalls,
      repo: {
        list: async () => existingContents.map((c) => ({ ...c, siteId: 'site-1', name: 'n', state: 'PUBLISHED' })),
        get: async () => { throw new Error('not used'); },
        pushContent: async () => { throw new Error('not used'); },
        publishContent: async (params: unknown) => {
          publishCalls.push(params);
          return { id: 'content-9' };
        },
      },
    };
  }

  function inlineFuture(existing: Array<{ id: string; key: string }>) {
    const { repo, publishCalls } = contentRepo(existing);
    const parent: any = { getConfig: () => ({ contentRepo: repo }) };
    const future = new ContentFuture({
      parent,
      siteId: 'site-1',
      inline: { key: 'home/main', name: 'Home page', metadata: { title: 'Luminarie Palmiro' }, body: '# Hi' },
    });
    return { future, publishCalls };
  }

  it('creates a new content when the key does not exist, with the fixed format, locale, and state', async () => {
    const { future, publishCalls } = inlineFuture([]);

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(publishCalls).toEqual([
      {
        siteId: 'site-1',
        name: 'Home page',
        key: 'home/main',
        locale: 'en-us',
        formatId: 'native:post:v01',
        fields: { body: '# Hi' },
        metadata: { title: 'Luminarie Palmiro' },
      },
    ]);
    expect(result.unwrap().id).toBe('content-9');
    expect(result.unwrap().key).toBe('home/main');
    expect(result.unwrap().state).toBe('PUBLISHED');
  });

  it('supersedes by key: an existing content id is resolved by key and passed to the publish (no second create)', async () => {
    const { future, publishCalls } = inlineFuture([{ id: 'content-1', key: 'home/main' }]);

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(publishCalls[0]).toMatchObject({ contentId: 'content-1', key: 'home/main' });
  });
});
