import { AssetPreviewBox } from './asset-preview';

/**
 * A site's public asset manifest (`/_walde/manifests/assets.json`): every
 * asset with its size and last modification, and — since the platform derives
 * preview renditions from PDF assets (spec
 * issues/2026-12-03-pdf-preview-auto-generation) — the state and pixel size
 * of each asset's renditions.
 *
 * The manifest is a public read document that gains attributes additively
 * within its stamp: a reader ignores what it does not know.
 */

/** Where a site's public asset manifest is served. */
export const ASSET_MANIFEST_PATH = '/_walde/manifests/assets.json';

/** Every reason the platform can fail to render a preview. */
export const ASSET_PREVIEW_REASONS = ['too-large', 'encrypted', 'not-a-pdf', 'corrupt'] as const;

/** Why the platform could not render a preview: the source is above the size cap, needs a password, is not a PDF by content, or cannot be opened. */
export type AssetPreviewReason = (typeof ASSET_PREVIEW_REASONS)[number];

/** One rendition as the asset manifest describes it: its box and the pixel size it was rendered at. */
export interface AssetPreviewRendition {
  readonly box: AssetPreviewBox;
  readonly width: number;
  readonly height: number;
}

/**
 * The preview state of an asset manifest entry, a closed union on `state`.
 * `none` means no rendition is to be expected — the asset is not a PDF, or
 * the generator has not reached it. The other three carry `updatedAt`, the
 * instant the generator last wrote the state (the platform stamps every
 * transition), when the manifest attribute holds a string there; a reader
 * builds a reload token from it, since a replaced PDF re-renders under the
 * same addresses. `ready` lists every rendition with the pixel size it was
 * rendered at.
 */
export type AssetPreviewState =
  | { readonly state: 'none' }
  | { readonly state: 'pending'; readonly updatedAt?: string }
  | { readonly state: 'ready'; readonly updatedAt?: string; readonly renditions: AssetPreviewRendition[] }
  | { readonly state: 'unavailable'; readonly updatedAt?: string; readonly reason: AssetPreviewReason };

/** One entry of the site's public asset manifest. */
export interface AssetManifestEntry {
  readonly key: string;
  readonly size: number;
  readonly lastModified: string;
  /** The state of the asset's preview renditions; `none` when the manifest carries no attribute for it. */
  readonly preview: AssetPreviewState;
}

/**
 * The resolved asset manifest: every entry plus the site's served base path
 * (the origin-scoped prefix under which every asset is served,
 * `<origin>/_walde/assets`) — the reference form components use.
 */
export interface AssetManifest {
  readonly entries: AssetManifestEntry[];
  readonly basePath: string;
}

/** Whether an HTTP status means a site has no asset manifest object: S3 behind CloudFront answers 403 for a missing key. */
export function isMissingAssetManifestStatus(status: number): boolean {
  return status === 403 || status === 404;
}

/** Type guard: whether a value is one of the preview reasons. */
export function isAssetPreviewReason(value: unknown): value is AssetPreviewReason {
  return typeof value === 'string' && (ASSET_PREVIEW_REASONS as readonly string[]).includes(value);
}
