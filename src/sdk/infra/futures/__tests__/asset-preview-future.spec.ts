import { describe, it, expect, vi } from 'vitest';

import { ok, err } from '@/std';
import type { Result } from '@/std';
import { AssetPreviewFuture, AssetPreviewsFuture } from '@/sdk/infra/futures/asset-preview-future';
import { WaldeConfigurationError, WaldeError, WaldeNetworkError } from '@/sdk/domain/errors';

/**
 * The two preview futures both asset chains share (spec
 * issues/2026-12-03-pdf-preview-auto-generation): the frontend chain
 * `walde.asset(source)` and the node admin chain
 * `site({ id }).asset({ key })`. Each resolve asks the site origin source
 * once — and only for an asset that has renditions, so a key that is not a
 * PDF's, or a source that names no asset, never costs the admin chain a site
 * read — and the source's answer is final: an origin to address from, or the
 * error to resolve to.
 */

const PDF_KEY = 'cataloghi/vb/listino-2026.pdf';
const ORIGIN = 'https://site.example';
const NO_ORIGIN = new WaldeConfigurationError("Site 'site-1' has no served origin yet");
const FAILED_READ = new WaldeNetworkError('HTTP 503: Service Unavailable', undefined, { statusCode: 503 });

function source(answering: string | WaldeError) {
  const origin = vi.fn(async () => (typeof answering === 'string' ? ok(answering) : err(answering)));
  return { siteOrigin: { origin }, origin };
}

/** The error side of a result the test asserts to be an error. */
function errorOf<T>(result: Result<T, WaldeError>): WaldeError {
  if (result.isOk()) {
    throw new Error('Expected the result to be an error');
  }
  return result.error;
}

describe('AssetPreviewsFuture', () => {
  it('reads the site origin once and lists every rendition on it, in ascending box order', async () => {
    const { siteOrigin, origin } = source(ORIGIN);

    const result = await new AssetPreviewsFuture({ assetKey: PDF_KEY, siteOrigin }).resolve();

    expect(result.unwrap()).toEqual({
      renditions: [
        { box: '240x240', url: `${ORIGIN}/_walde/assets/${PDF_KEY}.preview-240x240.jpg` },
        { box: '720x720', url: `${ORIGIN}/_walde/assets/${PDF_KEY}.preview-720x720.jpg` },
        { box: '1200x1200', url: `${ORIGIN}/_walde/assets/${PDF_KEY}.preview-1200x1200.jpg` },
      ],
    });
    expect(origin).toHaveBeenCalledTimes(1);
  });

  it('does not read the site for an asset that is not a PDF', async () => {
    const { siteOrigin, origin } = source(ORIGIN);

    const result = await new AssetPreviewsFuture({ assetKey: 'images/logo.png', siteOrigin }).resolve();

    expect(result.unwrap()).toEqual({ renditions: [] });
    expect(origin).not.toHaveBeenCalled();
  });

  it('does not read the site for a source that names no asset', async () => {
    const { siteOrigin, origin } = source(ORIGIN);

    const result = await new AssetPreviewsFuture({ assetKey: null, siteOrigin }).resolve();

    expect(result.unwrap()).toEqual({ renditions: [] });
    expect(origin).not.toHaveBeenCalled();
  });

  it('answers the error of a site without a served origin, read once', async () => {
    const { siteOrigin, origin } = source(NO_ORIGIN);

    const result = await new AssetPreviewsFuture({ assetKey: PDF_KEY, siteOrigin }).resolve();

    expect(errorOf(result)).toBe(NO_ORIGIN);
    expect(origin).toHaveBeenCalledTimes(1);
  });
});

describe('AssetPreviewFuture', () => {
  it('reads the site origin once and answers the box asked for on it', async () => {
    const { siteOrigin, origin } = source(ORIGIN);

    const result = await new AssetPreviewFuture({ assetKey: PDF_KEY, siteOrigin, box: '720x720' }).resolve();

    expect(result.unwrap()).toEqual({ box: '720x720', url: `${ORIGIN}/_walde/assets/${PDF_KEY}.preview-720x720.jpg` });
    expect(origin).toHaveBeenCalledTimes(1);
  });

  it('answers only the box asked for: each box of the ladder maps to its own address', async () => {
    const { siteOrigin } = source(ORIGIN);

    for (const box of ['240x240', '720x720', '1200x1200'] as const) {
      const result = await new AssetPreviewFuture({ assetKey: PDF_KEY, siteOrigin, box }).resolve();
      expect(result.unwrap()).toEqual({ box, url: `${ORIGIN}/_walde/assets/${PDF_KEY}.preview-${box}.jpg` });
    }
  });

  it('does not read the site for an asset that is not a PDF, and names the key', async () => {
    const { siteOrigin, origin } = source(ORIGIN);

    const result = await new AssetPreviewFuture({ assetKey: 'images/logo.png', siteOrigin, box: '240x240' }).resolve();

    const error = errorOf(result);
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toContain("Asset 'images/logo.png' has no preview rendition");
    expect(origin).not.toHaveBeenCalled();
  });

  it('does not read the site for a source that names no asset', async () => {
    const { siteOrigin, origin } = source(ORIGIN);

    const result = await new AssetPreviewFuture({ assetKey: null, siteOrigin, box: '240x240' }).resolve();

    const error = errorOf(result);
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    expect(error.message).toBe('The asset source names no asset, so it has no preview rendition');
    expect(origin).not.toHaveBeenCalled();
  });

  it('answers the error of a site without a served origin, read once', async () => {
    const { siteOrigin, origin } = source(NO_ORIGIN);

    const result = await new AssetPreviewFuture({ assetKey: PDF_KEY, siteOrigin, box: '240x240' }).resolve();

    expect(errorOf(result)).toBe(NO_ORIGIN);
    expect(origin).toHaveBeenCalledTimes(1);
  });

  it('answers a failed site read as its own error, never rejecting', async () => {
    const { siteOrigin } = source(FAILED_READ);

    const result = await new AssetPreviewFuture({ assetKey: PDF_KEY, siteOrigin, box: '240x240' }).resolve();

    expect(errorOf(result)).toBe(FAILED_READ);
  });
});
