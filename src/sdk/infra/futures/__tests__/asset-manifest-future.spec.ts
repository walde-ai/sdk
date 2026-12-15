import { describe, it, expect, vi, afterEach } from 'vitest';

import type { Result } from '@/std';
import { some, none } from '@/std';
import { MakeWalde } from '@/sdk/make-walde';
import { Site, SiteState } from '@/sdk/domain/entities/site';
import { WaldeConfigurationError, WaldeError, WaldeNetworkError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import { AssetManifestFuture } from '@/sdk/infra/futures/asset-manifest-future';
import { SiteFuture } from '@/sdk/infra/futures/site-future';
import { AssetManifestDtoMapper } from '@/sdk/infra/mappers/dto/asset-manifest-dto-mapper';
import { SiteAssetManifestReader } from '@/sdk/infra/adapters/site-asset-manifest-reader';
import { SiteRecordOriginSource } from '@/sdk/infra/adapters/site-record-origin-source';
import type { FetchImplementation } from '@/sdk/infra/adapters/http-request-handler';
import type { SiteRepository } from '@/sdk/domain/ports/out/site-repository';

/**
 * The public asset manifest (spec issues/2026-12-03-pdf-preview-auto-generation):
 * `walde.assets()` on the frontend and `site({ id }).assets()` on the admin
 * chain read `/_walde/manifests/assets.json` and answer every entry with the
 * state and pixel size of its preview renditions. An absent attribute reads
 * as `none`, and a site with no manifest object (403 or 404) as the empty
 * list, on both chains.
 *
 * The read judges the document exactly as the published admin reader did: a
 * document without an `assets` key is the empty list, one whose `assets` is
 * present but is not an array fails it, and an entry's long-standing
 * attributes are taken as the wire declares them.
 */

const SITE_URL = 'https://www.example.com/_walde/content';
const ORIGIN = 'https://www.example.com';
const MANIFEST_URL = `${ORIGIN}/_walde/manifests/assets.json`;
const STAMP = '2026-12-05T10:00:00.000Z';
const LAST_MODIFIED = '2026-12-04T09:00:00.000Z';

const READY_RENDITIONS = [
  { box: '240x240', width: 170, height: 240 },
  { box: '720x720', width: 510, height: 720 },
  { box: '1200x1200', width: 849, height: 1200 },
];

const READY_ATTRIBUTE = {
  state: 'ready',
  updatedAt: STAMP,
  renditions: [
    { box: '1200x1200', width: 849, height: 1200 },
    { box: '240x240', width: 170, height: 240 },
    { box: '720x720', width: 510, height: 720 },
  ],
};

const DOCUMENT = {
  apiVersion: '2026-05-09',
  assets: [
    { key: 'cataloghi/vb/listino-2026.pdf', size: 6700000, lastModified: LAST_MODIFIED, preview: READY_ATTRIBUTE },
    { key: 'cataloghi/vb/pending.pdf', size: 10, lastModified: LAST_MODIFIED, preview: { state: 'pending', updatedAt: STAMP } },
    { key: 'cataloghi/vb/locked.pdf', size: 10, lastModified: LAST_MODIFIED, preview: { state: 'unavailable', reason: 'encrypted', updatedAt: STAMP } },
    { key: 'images/logo.png', size: 10, lastModified: LAST_MODIFIED },
  ],
};

function stubFetch(status: number, body: string, contentType: string) {
  const fetchSpy = vi.fn<FetchImplementation>(async () => new Response(body, { status, headers: { 'content-type': contentType } }));
  vi.stubGlobal('fetch', fetchSpy);
  return fetchSpy;
}

function stubJson(document: unknown) {
  return stubFetch(200, JSON.stringify(document), 'application/json');
}

function entry(key: string, preview: unknown) {
  return { key, size: 1, lastModified: LAST_MODIFIED, preview };
}

function entryWithoutPreview(key: string) {
  return { key, size: 1, lastModified: LAST_MODIFIED };
}

/** The preview state of each entry, reading the given entries as the whole manifest through the frontend. */
async function previewsOf(assets: unknown[]) {
  stubJson({ apiVersion: '2026-05-09', assets });

  const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

  return result.unwrap().entries.map((asset) => asset.preview);
}

/** The error side of a result the test asserts to be an error. */
function errorOf<T>(result: Result<T, WaldeError>): WaldeError {
  if (result.isOk()) {
    throw new Error('Expected the result to be an error');
  }
  return result.error;
}

describe('walde.assets() on the frontend', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the public asset manifest from the site origin and answers every entry with its preview', async () => {
    const fetchSpy = stubJson(DOCUMENT);

    const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe(MANIFEST_URL);
    expect(result.unwrap()).toEqual({
      basePath: `${ORIGIN}/_walde/assets`,
      entries: [
        { key: 'cataloghi/vb/listino-2026.pdf', size: 6700000, lastModified: LAST_MODIFIED, preview: { state: 'ready', updatedAt: STAMP, renditions: READY_RENDITIONS } },
        { key: 'cataloghi/vb/pending.pdf', size: 10, lastModified: LAST_MODIFIED, preview: { state: 'pending', updatedAt: STAMP } },
        { key: 'cataloghi/vb/locked.pdf', size: 10, lastModified: LAST_MODIFIED, preview: { state: 'unavailable', updatedAt: STAMP, reason: 'encrypted' } },
        { key: 'images/logo.png', size: 10, lastModified: LAST_MODIFIED, preview: { state: 'none' } },
      ],
    });
  });

  it('maps a ready attribute to its renditions in ascending box order, with the pixel size the manifest carries', async () => {
    const [preview] = await previewsOf([entry('a.pdf', READY_ATTRIBUTE)]);

    expect(preview).toEqual({ state: 'ready', updatedAt: STAMP, renditions: READY_RENDITIONS });
  });

  it('maps pending, and unavailable with each of its reasons', async () => {
    const previews = await previewsOf([
      entry('a.pdf', { state: 'pending', updatedAt: STAMP }),
      entry('b.pdf', { state: 'unavailable', reason: 'too-large', updatedAt: STAMP }),
      entry('c.pdf', { state: 'unavailable', reason: 'encrypted', updatedAt: STAMP }),
      entry('d.pdf', { state: 'unavailable', reason: 'not-a-pdf', updatedAt: STAMP }),
      entry('e.pdf', { state: 'unavailable', reason: 'corrupt', updatedAt: STAMP }),
    ]);

    expect(previews).toEqual([
      { state: 'pending', updatedAt: STAMP },
      { state: 'unavailable', updatedAt: STAMP, reason: 'too-large' },
      { state: 'unavailable', updatedAt: STAMP, reason: 'encrypted' },
      { state: 'unavailable', updatedAt: STAMP, reason: 'not-a-pdf' },
      { state: 'unavailable', updatedAt: STAMP, reason: 'corrupt' },
    ]);
  });

  it('carries updatedAt on each of the three states the platform stamps', async () => {
    const previews = await previewsOf([
      entry('pending.pdf', { state: 'pending', updatedAt: '2026-12-05T09:00:00.000Z' }),
      entry('ready.pdf', { state: 'ready', updatedAt: '2026-12-05T10:00:00.000Z', renditions: READY_RENDITIONS }),
      entry('unavailable.pdf', { state: 'unavailable', updatedAt: '2026-12-05T11:00:00.000Z', reason: 'corrupt' }),
    ]);

    expect(previews.map((preview) => preview.state === 'none' ? undefined : preview.updatedAt)).toEqual([
      '2026-12-05T09:00:00.000Z',
      '2026-12-05T10:00:00.000Z',
      '2026-12-05T11:00:00.000Z',
    ]);
  });

  it('leaves updatedAt undefined when the attribute carries none or a non-string', async () => {
    const previews = await previewsOf([
      entry('a.pdf', { state: 'pending' }),
      entry('b.pdf', { state: 'ready', renditions: READY_RENDITIONS }),
      entry('c.pdf', { state: 'unavailable', reason: 'corrupt' }),
      entry('d.pdf', { state: 'pending', updatedAt: 1762720800000 }),
      entry('e.pdf', { state: 'unavailable', updatedAt: null, reason: 'corrupt' }),
    ]);

    for (const preview of previews) {
      expect(preview.state).not.toBe('none');
      if (preview.state !== 'none') {
        expect(preview.updatedAt).toBeUndefined();
      }
    }
  });

  it('reads an absent attribute as none', async () => {
    const previews = await previewsOf([entryWithoutPreview('catalogo.pdf'), entryWithoutPreview('logo.png')]);

    expect(previews).toEqual([{ state: 'none' }, { state: 'none' }]);
  });

  it('reads an attribute it does not recognize as none: the manifest is a public read document', async () => {
    const previews = await previewsOf([
      entry('a.pdf', { state: 'quarantined', updatedAt: STAMP }),
      entry('b.pdf', { state: 'unavailable', reason: 'printer-on-fire', updatedAt: STAMP }),
      entry('c.pdf', { state: 'ready', updatedAt: STAMP }),
      entry('d.pdf', { state: 'ready', updatedAt: STAMP, renditions: 'none' }),
    ]);

    expect(previews).toEqual([{ state: 'none' }, { state: 'none' }, { state: 'none' }, { state: 'none' }]);
  });

  it('lists only the renditions of the ladder, skipping a box or a size it cannot read', async () => {
    const [preview] = await previewsOf([
      entry('a.pdf', {
        state: 'ready',
        updatedAt: STAMP,
        renditions: [
          { box: '2000x2000', width: 1414, height: 2000 },
          { box: '720x720', width: 'wide', height: 720 },
          { box: '1200x1200', width: 849, height: 1200 },
          { box: '240x240', width: 170, height: 240 },
        ],
      }),
    ]);

    expect(preview).toEqual({
      state: 'ready',
      updatedAt: STAMP,
      renditions: [{ box: '240x240', width: 170, height: 240 }, { box: '1200x1200', width: 849, height: 1200 }],
    });
  });

  it('does not consult the stamp: a document with no apiVersion maps all the same', async () => {
    stubJson({ assets: [entryWithoutPreview('catalogo.pdf')] });

    const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

    expect(result.unwrap().entries).toEqual([expect.objectContaining({ key: 'catalogo.pdf', preview: { state: 'none' } })]);
  });

  it("takes an entry's long-standing attributes as the wire declares them, as the published reader did", async () => {
    stubJson({ apiVersion: '2026-05-09', assets: [{ key: 'a.pdf', size: 1 }] });

    const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

    expect(result.unwrap().entries).toEqual([{ key: 'a.pdf', size: 1, lastModified: undefined, preview: { state: 'none' } }]);
  });

  it('maps a missing manifest object (403 and 404) to the empty list', async () => {
    for (const status of [403, 404]) {
      stubFetch(status, '<Error><Code>AccessDenied</Code></Error>', 'application/xml');

      const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

      expect(result.unwrap()).toEqual({ entries: [], basePath: `${ORIGIN}/_walde/assets` });
    }
  });

  it('reads a JSON document without an assets key as no entries, as the published reader did', async () => {
    // `data.assets ?? []` read an absent key and a null one alike as no entries.
    for (const document of [{}, { apiVersion: '2026-05-09' }, { assets: null }, []]) {
      stubJson(document);

      const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

      expect(result.unwrap()).toEqual({ entries: [], basePath: `${ORIGIN}/_walde/assets` });
    }
  });

  it('fails the read when assets is present but is not an array, as the published reader did', async () => {
    for (const document of [{ assets: 'none' }, { assets: {} }, { assets: 5 }, { assets: false }]) {
      stubJson(document);

      const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

      expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
    }
  });

  it('errors on any other failing status', async () => {
    stubFetch(500, '', 'text/html');

    const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeNetworkError);
  });

  it('errors when the site does not answer a JSON document', async () => {
    stubFetch(200, '<!doctype html><title>Site</title>', 'text/html');

    const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
  });

  it('errors when the body is empty or null', async () => {
    for (const body of ['', 'null']) {
      stubFetch(200, body, 'application/json');

      const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

      expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
    }
  });

  it('errors on an entry that is not an object', async () => {
    // A null element already failed the published reader (a TypeError it caught); a string is refused the same way.
    for (const document of [{ assets: [null] }, { assets: [entryWithoutPreview('a.pdf'), 'not-an-entry'] }]) {
      stubJson(document);

      const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

      expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
    }
  });

  it('errors, never rejects, when the request itself fails', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn<FetchImplementation>(async () => {
        throw new TypeError('fetch failed');
      })
    );

    const result = await MakeWalde({ url: SITE_URL }).assets().resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
  });
});

function adminSitesRepo(site: Site): { get: ReturnType<typeof vi.fn>; sitesRepo: SiteRepository } {
  const get = vi.fn(async () => site);
  return { get, sitesRepo: { get } as unknown as SiteRepository };
}

function adminManifestFuture(sitesRepo: SiteRepository, fetchImpl: FetchImplementation): AssetManifestFuture {
  return new AssetManifestFuture(
    new SiteAssetManifestReader(new SiteRecordOriginSource(sitesRepo, 'site-1'), fetchImpl),
    new AssetManifestDtoMapper()
  );
}

function fetchAnswering(status: number, body: string) {
  return vi.fn<FetchImplementation>(async () => new Response(body, { status }));
}

describe('the admin construction of AssetManifestFuture', () => {
  const served = new Site('site-1', 'Site', SiteState.UPDATED, undefined, some('https://site.example/'));

  it('reads the site once to learn its origin, then the manifest from it without a trailing slash', async () => {
    const { get, sitesRepo } = adminSitesRepo(served);
    const fetchImpl = fetchAnswering(200, JSON.stringify(DOCUMENT));

    const result = await adminManifestFuture(sitesRepo, fetchImpl).resolve();

    expect(get).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith('site-1');
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(fetchImpl.mock.calls[0][0]).toBe('https://site.example/_walde/manifests/assets.json');
    expect(result.unwrap().basePath).toBe('https://site.example/_walde/assets');
    expect(result.unwrap().entries.map((asset) => asset.preview.state)).toEqual(['ready', 'pending', 'unavailable', 'none']);
    expect(result.unwrap().entries.map((asset) => (asset.preview.state === 'none' ? undefined : asset.preview.updatedAt))).toEqual([
      STAMP,
      STAMP,
      STAMP,
      undefined,
    ]);
  });

  it('maps a missing manifest object (404 and 403) to the empty list', async () => {
    for (const status of [404, 403]) {
      const { sitesRepo } = adminSitesRepo(served);

      const result = await adminManifestFuture(sitesRepo, fetchAnswering(status, '')).resolve();

      expect(result.unwrap()).toEqual({ entries: [], basePath: 'https://site.example/_walde/assets' });
    }
  });

  it('reads a JSON document without an assets key as no entries, as the published reader did', async () => {
    // `data.assets ?? []` read an absent key and a null one alike as no entries, and found no key on a document that is not an object.
    for (const body of ['{}', '{"apiVersion":"2026-05-09"}', '{"assets":null}', '[]', '"a string document"', '5']) {
      const { sitesRepo } = adminSitesRepo(served);

      const result = await adminManifestFuture(sitesRepo, fetchAnswering(200, body)).resolve();

      expect(result.unwrap()).toEqual({ entries: [], basePath: 'https://site.example/_walde/assets' });
    }
  });

  it('fails the read when assets is present but is not an array, as the published reader did', async () => {
    for (const body of ['{"assets":"none"}', '{"assets":{}}', '{"assets":5}', '{"assets":false}']) {
      const { sitesRepo } = adminSitesRepo(served);

      const result = await adminManifestFuture(sitesRepo, fetchAnswering(200, body)).resolve();

      expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
    }
  });

  it('fails the read when the document is null, as the published reader did', async () => {
    const { sitesRepo } = adminSitesRepo(served);

    const result = await adminManifestFuture(sitesRepo, fetchAnswering(200, 'null')).resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
  });

  it('errors when the body is not JSON, without rejecting', async () => {
    const { sitesRepo } = adminSitesRepo(served);

    const result = await adminManifestFuture(sitesRepo, fetchAnswering(200, '<!doctype html><title>Site</title>')).resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeUnexpectedError);
  });

  it('errors on any other failing status, without rejecting', async () => {
    const { sitesRepo } = adminSitesRepo(served);

    const result = await adminManifestFuture(sitesRepo, fetchAnswering(500, '')).resolve();

    const error = errorOf(result);
    expect(error).toBeInstanceOf(WaldeNetworkError);
    expect(error.message).toBe('Failed to fetch asset manifest: 500');
  });

  it('answers a WaldeConfigurationError for a site without a served origin, fetching nothing', async () => {
    const { sitesRepo } = adminSitesRepo(new Site('site-1', 'Site', SiteState.UPDATE_REQUESTED, undefined, none()));
    const fetchImpl = fetchAnswering(200, '{}');

    const result = await adminManifestFuture(sitesRepo, fetchImpl).resolve();

    const error = errorOf(result);
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toBe("Site 'site-1' has no served origin yet");
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('answers a failed site read as its error, without rejecting', async () => {
    const failure = new Error('GET /v1/sites/site-1 failed');
    const sitesRepo = { get: vi.fn(async () => Promise.reject(failure)) } as unknown as SiteRepository;

    const result = await adminManifestFuture(sitesRepo, fetchAnswering(200, '{}')).resolve();

    expect(errorOf(result).message).toBe('GET /v1/sites/site-1 failed');
  });
});

describe('the admin site chain', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const parent = {
    assetUploadCredentialsRepo: {},
    s3AssetFilesRepoFactory: {},
    assetEventRepo: {},
  } as never;

  it('site({ id }).assets() wires the site read and the public read together', async () => {
    const { get, sitesRepo } = adminSitesRepo(new Site('site-1', 'Site', SiteState.UPDATED, undefined, some('https://site.example')));
    const fetchSpy = stubJson(DOCUMENT);

    const result = await new SiteFuture({ parent, sitesRepo, siteId: 'site-1' }).assets().resolve();

    expect(get).toHaveBeenCalledTimes(1);
    expect(fetchSpy).toHaveBeenCalledTimes(1);
    expect(fetchSpy.mock.calls[0][0]).toBe('https://site.example/_walde/manifests/assets.json');
    expect(result.unwrap().entries).toHaveLength(4);
    expect(result.unwrap().entries[0].preview).toEqual({ state: 'ready', updatedAt: STAMP, renditions: READY_RENDITIONS });
  });

  it('site({ id }).assets() refuses a site chain without an id', () => {
    const { sitesRepo } = adminSitesRepo(new Site('site-1', 'Site', SiteState.UPDATED));

    expect(() => new SiteFuture({ parent, sitesRepo }).assets()).toThrow(WaldeConfigurationError);
  });
});
