import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

import type { Result } from '@/std';
import { MakeWalde } from '@/sdk/make-walde';
import { ContentPart } from '@/sdk/domain/entities/content-part';
import { FilePart } from '@/sdk/domain/entities/file-part';
import { ImagePart } from '@/sdk/domain/entities/image-part';
import { StringPart } from '@/sdk/domain/entities/string-part';
import { WaldeConfigurationError, WaldeError, WaldeUsageError } from '@/sdk/domain/errors';

/**
 * The frontend asset chain (spec issues/2026-12-03-pdf-preview-auto-generation):
 * `walde.asset(source)` takes an asset by key or as the content part of a
 * `file` or `image` field, and its `previews()` and `preview({ box })`
 * answer where the platform's derived renditions of the PDF live. The address
 * is a contract — `<site origin>/_walde/assets/<key>.preview-<W>x<H>.jpg`,
 * the key's bytes verbatim — built from the configured site origin, so
 * neither accessor performs any I/O.
 */

const SITE_URL = 'https://www.example.com/_walde/content';
const ORIGIN = 'https://www.example.com';
const PDF_KEY = 'cataloghi/vb/listino-2026.pdf';
const RENDITION_BASE = `${ORIGIN}/_walde/assets/${PDF_KEY}.preview`;

function rendition(box: '240x240' | '720x720' | '1200x1200') {
  return { box, url: `${RENDITION_BASE}-${box}.jpg` };
}

function part(formatPart: FilePart | ImagePart | StringPart, data: unknown): ContentPart {
  return new ContentPart(formatPart, data);
}

/** The error side of a result the test asserts to be an error. */
function errorOf<T>(result: Result<T, WaldeError>): WaldeError {
  if (result.isOk()) {
    throw new Error('Expected the result to be an error');
  }
  return result.error;
}

describe('walde.asset(source).preview({ box })', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves to the box and the absolute address of its rendition, for an asset by key', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset({ key: PDF_KEY }).preview({ box: '720x720' }).resolve();

    expect(result.unwrap()).toEqual({ box: '720x720', url: 'https://www.example.com/_walde/assets/cataloghi/vb/listino-2026.pdf.preview-720x720.jpg' });
  });

  it('addresses every box of the ladder, smallest first in the chain', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const boxes = ['240x240', '720x720', '1200x1200'] as const;
    for (const box of boxes) {
      const result = await walde.asset({ key: PDF_KEY }).preview({ box }).resolve();
      expect(result.unwrap()).toEqual(rendition(box));
    }
  });

  it('takes the content part of a file field and drops the leading assets/ from its value', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset(part(new FilePart(), `assets/${PDF_KEY}`)).preview({ box: '240x240' }).resolve();

    expect(result.unwrap()).toEqual(rendition('240x240'));
  });

  it('takes the content part of an image field the same way', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset(part(new ImagePart(), `assets/${PDF_KEY}`)).preview({ box: '1200x1200' }).resolve();

    expect(result.unwrap()).toEqual(rendition('1200x1200'));
  });

  it('keeps the key bytes verbatim: the casing is not touched', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset({ key: 'cataloghi/1aid/Catalogo.PDF' }).preview({ box: '240x240' }).resolve();

    expect(result.unwrap().url).toBe(`${ORIGIN}/_walde/assets/cataloghi/1aid/Catalogo.PDF.preview-240x240.jpg`);
  });

  it('applies the .pdf test case-insensitively', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    for (const key of ['listino.PDF', 'listino.Pdf', 'listino.pDf']) {
      const result = await walde.asset({ key }).preview({ box: '240x240' }).resolve();
      expect(result.isOk()).toBe(true);
      expect(result.unwrap().url).toBe(`${ORIGIN}/_walde/assets/${key}.preview-240x240.jpg`);
    }
  });

  it('keeps a key with spaces and non-ASCII characters unencoded', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset({ key: 'cataloghi/città/red flower.pdf' }).preview({ box: '240x240' }).resolve();

    expect(result.unwrap().url).toBe(`${ORIGIN}/_walde/assets/cataloghi/città/red flower.pdf.preview-240x240.jpg`);
  });

  it('refuses a box outside the ladder: a compile error, and a refusal for a JavaScript caller', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    // @ts-expect-error — a box outside the ladder does not compile
    const result = await walde.asset({ key: PDF_KEY }).preview({ box: '999x999' }).resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeConfigurationError);
  });

  it('builds the address from the site origin the SDK is configured with', async () => {
    const withContentPath = MakeWalde({ url: 'https://shop.example/_walde/content' });
    const withBareOrigin = MakeWalde({ url: 'https://shop.example' });
    const withTrailingSlash = MakeWalde({ url: 'https://shop.example/' });

    for (const walde of [withContentPath, withBareOrigin, withTrailingSlash]) {
      const result = await walde.asset({ key: PDF_KEY }).preview({ box: '240x240' }).resolve();
      expect(result.unwrap().url).toBe(`https://shop.example/_walde/assets/${PDF_KEY}.preview-240x240.jpg`);
    }
  });

  it('uses window.location.origin in the browser, where no url is configured', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://browser.example' } });

    const result = await MakeWalde().asset({ key: PDF_KEY }).preview({ box: '240x240' }).resolve();

    expect(result.unwrap().url).toBe(`https://browser.example/_walde/assets/${PDF_KEY}.preview-240x240.jpg`);
  });

  it('performs no I/O', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    await walde.asset({ key: PDF_KEY }).preview({ box: '240x240' }).resolve();
    await walde.asset(part(new FilePart(), `assets/${PDF_KEY}`)).previews().resolve();

    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses an asset whose key is not a PDF, naming the key', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset({ key: 'images/logo.png' }).preview({ box: '240x240' }).resolve();

    const error = errorOf(result);
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toContain("Asset 'images/logo.png' has no preview rendition");
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('refuses a part of another format, which names no asset', async () => {
    const walde = MakeWalde({ url: SITE_URL });
    const notAnAsset = part(new StringPart(), `assets/${PDF_KEY}`);

    const result = await walde.asset(notAnAsset).preview({ box: '240x240' }).resolve();

    const error = errorOf(result);
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toBe('The asset source names no asset, so it has no preview rendition');
  });

  it('refuses an empty file field, which names no asset', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset(part(new FilePart(), '')).preview({ box: '240x240' }).resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeConfigurationError);
  });

  it('refuses a source that is not there, which names no asset', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    // A content field the post does not carry indexes to undefined at run time.
    const result = await walde.asset(undefined as never).preview({ box: '240x240' }).resolve();

    expect(errorOf(result)).toBeInstanceOf(WaldeConfigurationError);
  });
});

describe('walde.asset(source).previews()', () => {
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('resolves to every rendition in ascending box order', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset({ key: PDF_KEY }).previews().resolve();

    expect(result.unwrap()).toEqual({
      renditions: [rendition('240x240'), rendition('720x720'), rendition('1200x1200')],
    });
    expect(result.unwrap().renditions.map((entry) => entry.box)).toEqual(['240x240', '720x720', '1200x1200']);
  });

  it('takes the content part of a file field', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const { renditions } = (await walde.asset(part(new FilePart(), `assets/${PDF_KEY}`)).previews().resolve()).unwrap();

    expect(renditions).toEqual([rendition('240x240'), rendition('720x720'), rendition('1200x1200')]);
  });

  it('resolves to the empty list for an asset that is not a PDF', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset({ key: 'images/logo.png' }).previews().resolve();

    expect(result.unwrap()).toEqual({ renditions: [] });
  });

  it('resolves to the empty list for an empty file field: no rendition, no image', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset(part(new FilePart(), '')).previews().resolve();

    expect(result.unwrap()).toEqual({ renditions: [] });
  });

  it('resolves to the empty list for a part of another format', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    const result = await walde.asset(part(new StringPart(), `assets/${PDF_KEY}`)).previews().resolve();

    expect(result.unwrap()).toEqual({ renditions: [] });
  });

  it('performs no I/O', async () => {
    const walde = MakeWalde({ url: SITE_URL });

    await walde.asset({ key: PDF_KEY }).previews().resolve();
    await walde.asset({ key: 'images/logo.png' }).previews().resolve();

    expect(fetchSpy).not.toHaveBeenCalled();
  });
});

describe('FrontendAssetFuture', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('is pure navigation: it refuses direct resolution and touches no network', async () => {
    const fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);

    const future = MakeWalde({ url: SITE_URL }).asset({ key: PDF_KEY });

    await expect(future.resolve()).rejects.toBeInstanceOf(WaldeUsageError);
    await expect(future.resolve()).rejects.toThrow(/not directly resolvable — call previews\(\) or preview\(\)/);
    expect(fetchSpy).not.toHaveBeenCalled();
  });
});
