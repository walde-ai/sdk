import { describe, it, expect, vi } from 'vitest';

import { AssetFuture } from '../asset-future';
import { AssetManifestFuture } from '../asset-manifest-future';
import { ContentFuture } from '../content-future';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';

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

function makeDeps(overrides: { uploadFile?: (file: { path: string }) => Promise<void> } = {}) {
  const events: Array<{ siteId: string; events: unknown[] }> = [];
  const uploadedFiles: Array<{ key: string; size: number }> = [];
  const credentialsRequests: string[] = [];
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
    uploadedFiles,
    credentialsRequests,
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
    siteId: 'site-1',
    assetKey: key,
    assetUploadCredentialsRepo: deps.assetUploadCredentialsRepo,
    s3AssetFilesRepoFactory: deps.s3AssetFilesRepoFactory,
    assetEventRepo: deps.assetEventRepo,
  });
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
    expect(result.isErr()).toBe(true);
    expect((result.error as Error).message).toContain('No asset operation specified');
  });
});

describe('AssetManifestFuture (issue #1349)', () => {
  const site = {
    id: 'site-1',
    name: 'Site',
    state: 'UPDATED',
    url: { isSome: () => true, isNone: () => false, value: 'https://site.example/' },
  };
  const sitesRepo = { get: async () => site };

  function manifestFuture(status: number, body?: unknown) {
    const fetchImpl = vi.fn(async () =>
      new Response(body === undefined ? null : JSON.stringify(body), { status }),
    ) as unknown as typeof globalThis.fetch;
    return { future: new AssetManifestFuture(sitesRepo as never, 'site-1', fetchImpl), fetchImpl };
  }

  it('reads the public manifest from the site origin and returns entries plus the served base path', async () => {
    const { future, fetchImpl } = manifestFuture(200, {
      apiVersion: '2026-05-09',
      assets: [{ key: 'hero-1.jpg', size: 10, lastModified: '2026-10-10T00:00:00Z' }],
    });

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect((fetchImpl as unknown as { mock: { calls: unknown[][] } }).mock.calls[0][0]).toBe(
      'https://site.example/_walde/manifests/assets.json',
    );
    expect(result.value).toEqual({
      entries: [{ key: 'hero-1.jpg', size: 10, lastModified: '2026-10-10T00:00:00Z' }],
      basePath: 'https://site.example/_walde/assets',
    });
  });

  it('maps a missing manifest object (404 and 403) to the empty list', async () => {
    for (const status of [404, 403]) {
      const { future } = manifestFuture(status);
      const result = await future.resolve();
      expect(result.isOk()).toBe(true);
      expect(result.value.entries).toEqual([]);
      expect(result.value.basePath).toBe('https://site.example/_walde/assets');
    }
  });

  it('errors on any other failing status', async () => {
    const { future } = manifestFuture(500);
    const result = await future.resolve();
    expect(result.isErr()).toBe(true);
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
    expect(result.value.id).toBe('content-9');
    expect(result.value.key).toBe('home/main');
    expect(result.value.state).toBe('PUBLISHED');
  });

  it('supersedes by key: an existing content id is resolved by key and passed to the publish (no second create)', async () => {
    const { future, publishCalls } = inlineFuture([{ id: 'content-1', key: 'home/main' }]);

    const result = await future.resolve();

    expect(result.isOk()).toBe(true);
    expect(publishCalls[0]).toMatchObject({ contentId: 'content-1', key: 'home/main' });
  });
});
