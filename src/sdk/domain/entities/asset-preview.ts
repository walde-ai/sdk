import { Result, err, ok } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors/walde-configuration-error';
import { ContentPart } from './content-part';

/**
 * The derived preview renditions of a PDF asset (spec
 * issues/2026-12-03-pdf-preview-auto-generation): the rendition ladder, the
 * `.pdf` test, and the address rule that both asset chains — the frontend
 * `walde.asset(source)` and the admin `site({ id }).asset({ key })` — answer
 * through.
 *
 * The platform renders page 1 of every asset whose key ends in `.pdf` into
 * one JPEG per box of the ladder, served at
 * `<site origin>/_walde/assets/<key>.preview-<W>x<H>.jpg`. The address is a
 * contract computable from the asset key alone — a frontend on any SDK
 * version reaches it by appending the suffix — so the chain performs no I/O.
 * A rendition's state and pixel size ride on the public asset manifest
 * (`AssetPreviewState`), never on its address.
 */

/** The rendition ladder, ascending: the `WxH` square page 1 is fit into, width before height. */
export const ASSET_PREVIEW_BOXES = ['240x240', '720x720', '1200x1200'] as const;

/** A box of the rendition ladder. A box outside it does not compile. */
export type AssetPreviewBox = (typeof ASSET_PREVIEW_BOXES)[number];

/** Where one rendition of an asset lives: its box and its absolute address. */
export interface AssetPreview {
  readonly box: AssetPreviewBox;
  readonly url: string;
}

/** Every rendition of an asset, in ascending box order — the empty list for an asset that has none. */
export interface AssetPreviews {
  readonly renditions: AssetPreview[];
}

/**
 * The asset an `asset(source)` call names: by key — the identifier the asset
 * manifest, the Assets page, and the admin chain use — or as the content
 * part of a `file` or `image` field, whose value is `assets/` plus that key.
 */
export type AssetKeySource = { readonly key: string } | ContentPart;

const ASSET_URL_PREFIX = 'assets/';
const RENDITION_PATH_PREFIX = '/_walde/assets/';
const PDF_EXTENSION = '.pdf';
const RENDITION_SUFFIX = '.preview-';

/**
 * The asset key a source names, or null when it names no asset: a part that
 * is not a `file` or `image` field, an empty one, or a source that is not
 * there at all (a content field the post does not carry) names none.
 */
export function assetKeyOf(source: AssetKeySource | undefined): string | null {
  if (source === undefined || source === null) {
    return null;
  }
  if ('key' in source) {
    return source.key;
  }
  return assetKeyOfPart(source);
}

/**
 * Whether an asset key names a PDF: it ends in `.pdf`, case-insensitively.
 * This is the only case-insensitive step — a rendition keeps the source
 * key's bytes verbatim (`Catalogo.PDF.preview-240x240.jpg`).
 */
export function namesPdfAsset(assetKey: string | null): assetKey is string {
  return assetKey !== null && assetKey.toLowerCase().endsWith(PDF_EXTENSION);
}

/** The absolute address of one rendition of a PDF asset on a site origin. */
export function assetPreviewUrl(params: { origin: string; assetKey: string; box: AssetPreviewBox }): string {
  return `${params.origin}${RENDITION_PATH_PREFIX}${params.assetKey}${RENDITION_SUFFIX}${params.box}.jpg`;
}

/** Every rendition of a PDF asset on a site origin, in ascending box order. */
export function assetPreviews(params: { origin: string; assetKey: string }): AssetPreviews {
  const renditions = ASSET_PREVIEW_BOXES.map((box) => ({
    box,
    url: assetPreviewUrl({ origin: params.origin, assetKey: params.assetKey, box }),
  }));
  return { renditions };
}

/** One rendition of a PDF asset, or the error naming why the asset has none. */
export function assetPreview(params: { origin: string; assetKey: string; box: AssetPreviewBox }): Result<AssetPreview, WaldeConfigurationError> {
  const rendition = assetPreviews(params).renditions.find((candidate) => candidate.box === params.box);
  if (rendition === undefined) {
    return err(noAssetPreviewError({ assetKey: params.assetKey, box: params.box }));
  }
  return ok(rendition);
}

/**
 * The error `preview({ box })` resolves to for an asset that has no
 * renditions: a source that names no asset, or a key that is not a PDF's.
 */
export function noAssetPreviewError(params: { assetKey: string | null; box: AssetPreviewBox }): WaldeConfigurationError {
  if (params.assetKey === null) {
    return new WaldeConfigurationError('The asset source names no asset, so it has no preview rendition', { box: params.box });
  }
  return new WaldeConfigurationError(
    `Asset '${params.assetKey}' has no preview rendition: only an asset whose key ends in '${PDF_EXTENSION}' has one`,
    { assetKey: params.assetKey, box: params.box },
  );
}

function assetKeyOfPart(part: ContentPart): string | null {
  if (part.format !== 'file' && part.format !== 'image') {
    return null;
  }
  const value: unknown = part.data;
  if (typeof value !== 'string' || !value.startsWith(ASSET_URL_PREFIX)) {
    return null;
  }
  const assetKey = value.slice(ASSET_URL_PREFIX.length);
  if (assetKey === '') {
    return null;
  }
  return assetKey;
}
