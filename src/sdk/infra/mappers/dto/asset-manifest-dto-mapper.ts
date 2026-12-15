import { Result, err, ok } from '@/std';
import { WaldeError, WaldeUnexpectedError } from '@/sdk/domain/errors';
import {
  AssetManifest,
  AssetManifestEntry,
  AssetPreviewReason,
  AssetPreviewRendition,
  AssetPreviewState,
  isAssetPreviewReason,
} from '@/sdk/domain/entities/asset-manifest';
import { ASSET_PREVIEW_BOXES, AssetPreviewBox } from '@/sdk/domain/entities/asset-preview';
import { AssetManifestRead } from '@/sdk/domain/ports/out/asset-manifest-reader';

/**
 * An entry as the wire carries it. The three attributes every manifest has
 * always held are trusted as declared, the way the published reader trusted
 * them; only `preview` is new, and it alone is read defensively.
 */
interface AssetManifestWireEntry {
  key: string;
  size: number;
  lastModified: string;
  preview?: unknown;
}

/** A rendition as the wire carries it. */
interface AssetPreviewWireRendition {
  box: string;
  width: number;
  height: number;
}

/**
 * DTO mapper for the public asset manifest. The manifest keeps its
 * `2026-05-09` stamp and gains the `preview` attribute additively: an entry
 * written before the attribute existed reads back with the state `none`, and
 * so does an attribute this SDK does not recognize — a reader of a public
 * read document never fails on what it does not know.
 *
 * The document itself is judged exactly as the published admin reader judged
 * it, so the read gains an attribute and changes nothing else. A site with no
 * manifest object, or a document without an `assets` key (a `null` one
 * counts as none), is the empty list. A document that is `null`, an `assets`
 * that is present but is not an array, and an entry that is not an object
 * each fail the read, as each threw there.
 */
export class AssetManifestDtoMapper {
  /** The domain manifest of a read, or the typed error for a malformed document, `assets`, or entry. */
  toDomain(read: AssetManifestRead): Result<AssetManifest, WaldeError> {
    if (read.kind === 'absent') {
      return ok(toManifest(read.origin, []));
    }
    if (read.document === null) {
      return err(invalidManifest(read.origin, 'the document is null'));
    }
    // A document that is not an object (an array, a string, a number) carries no `assets` to read.
    const assets = isRecord(read.document) ? read.document.assets : undefined;
    if (assets === undefined || assets === null) {
      return ok(toManifest(read.origin, []));
    }
    if (!Array.isArray(assets)) {
      return err(invalidManifest(read.origin, "'assets' is not an array"));
    }
    // The elements are taken as declared; only one that is not an object at all is refused.
    const entries: AssetManifestEntry[] = [];
    for (const asset of assets as AssetManifestWireEntry[]) {
      if (!isRecord(asset)) {
        return err(
          new WaldeUnexpectedError(
            `Invalid asset manifest entry on '${read.origin}': expected an object`,
            new Error('Invalid asset manifest entry')
          )
        );
      }
      entries.push(toEntry(asset));
    }
    return ok(toManifest(read.origin, entries));
  }
}

function invalidManifest(origin: string, detail: string): WaldeUnexpectedError {
  return new WaldeUnexpectedError(`Invalid asset manifest on '${origin}': ${detail}`, new Error('Invalid asset manifest'));
}

function toManifest(origin: string, entries: AssetManifestEntry[]): AssetManifest {
  return { entries, basePath: `${origin}/_walde/assets` };
}

function toEntry(wireEntry: AssetManifestWireEntry): AssetManifestEntry {
  return {
    key: wireEntry.key,
    size: wireEntry.size,
    lastModified: wireEntry.lastModified,
    preview: toPreviewState(wireEntry.preview),
  };
}

/** The `preview` attribute as the domain state; absent or unrecognized, it reads as `none`. */
function toPreviewState(attribute: unknown): AssetPreviewState {
  if (!isRecord(attribute)) {
    return noPreview();
  }
  switch (attribute.state) {
    case 'pending':
      return { state: 'pending', ...updatedAtOf(attribute) };
    case 'ready': {
      const renditions = readyRenditions(attribute.renditions);
      if (renditions === null) {
        return noPreview();
      }
      return { state: 'ready', ...updatedAtOf(attribute), renditions };
    }
    case 'unavailable': {
      if (!isAssetPreviewReason(attribute.reason)) {
        return noPreview();
      }
      return { state: 'unavailable', ...updatedAtOf(attribute), reason: attribute.reason };
    }
    default:
      return noPreview();
  }
}

/**
 * The `updatedAt` member of a state: the attribute's instant when the wire
 * carries a string there, and no member at all otherwise, so the state reads
 * it as undefined.
 */
function updatedAtOf(attribute: Record<string, unknown>): { readonly updatedAt?: string } {
  if (typeof attribute.updatedAt === 'string') {
    return { updatedAt: attribute.updatedAt };
  }
  return {};
}

/** The renditions of the ladder a `ready` attribute carries, in ascending box order and without one outside the ladder or with an unreadable size; null when the attribute does not list an array. */
function readyRenditions(renditions: unknown): AssetPreviewRendition[] | null {
  if (!Array.isArray(renditions)) {
    return null;
  }
  return ASSET_PREVIEW_BOXES.flatMap((box: AssetPreviewBox) => {
    const rendition = renditions.find((candidate): candidate is AssetPreviewWireRendition => isWireRendition(candidate) && candidate.box === box);
    if (rendition === undefined) {
      return [];
    }
    return [{ box, width: rendition.width, height: rendition.height }];
  });
}

function noPreview(): AssetPreviewState {
  return { state: 'none' };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isWireRendition(value: unknown): value is AssetPreviewWireRendition {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.box === 'string' && isPixelSize(value.width) && isPixelSize(value.height);
}

function isPixelSize(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}
