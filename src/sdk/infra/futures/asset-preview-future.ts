import { Future, Result, err, ok } from '@/std';
import { WaldeError } from '@/sdk/domain/errors';
import { AssetPreview, AssetPreviewBox, AssetPreviews, assetPreview, assetPreviews, namesPdfAsset, noAssetPreviewError } from '@/sdk/domain/entities/asset-preview';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';

/** What a preview future needs: the asset its chain named, and the site its renditions are addressed from. */
export interface AssetPreviewParams {
  /** The asset key, or null when the chain's source names no asset. */
  readonly assetKey: string | null;
  /** Answers the site origin the renditions are addressed from. */
  readonly siteOrigin: SiteOriginSource;
}

/** What `preview({ box })` adds to the params: the one box asked for. */
export type AssetPreviewBoxParams = AssetPreviewParams & { readonly box: AssetPreviewBox };

/**
 * "Where is every rendition of this asset": resolves to the renditions in
 * ascending box order. An asset that has none — a source naming no asset, or
 * a key that is not a PDF's — resolves to the empty list before the site is
 * read, so that answer never costs the admin chain a request. On the frontend
 * the origin is configured, so no resolve performs any I/O at all.
 */
export class AssetPreviewsFuture extends Future<AssetPreviews, AssetPreviewParams> {
  constructor(params: AssetPreviewParams) {
    super({ parent: params });
  }

  async resolve(): Promise<Result<AssetPreviews, WaldeError>> {
    const assetKey = this.parent.assetKey;
    if (!namesPdfAsset(assetKey)) {
      return ok({ renditions: [] });
    }
    const origin = await this.parent.siteOrigin.origin();
    if (origin.isErr()) {
      return err(origin.error);
    }
    return ok(assetPreviews({ origin: origin.value, assetKey }));
  }
}

/**
 * "Where is the rendition of this asset in this box": resolves to the box and
 * its absolute address, or to a `WaldeConfigurationError` naming why the asset
 * has none.
 */
export class AssetPreviewFuture extends Future<AssetPreview, AssetPreviewBoxParams> {
  constructor(params: AssetPreviewBoxParams) {
    super({ parent: params });
  }

  async resolve(): Promise<Result<AssetPreview, WaldeError>> {
    const assetKey = this.parent.assetKey;
    if (!namesPdfAsset(assetKey)) {
      return err(noAssetPreviewError({ assetKey, box: this.parent.box }));
    }
    const origin = await this.parent.siteOrigin.origin();
    if (origin.isErr()) {
      return err(origin.error);
    }
    return assetPreview({ origin: origin.value, assetKey, box: this.parent.box });
  }
}
