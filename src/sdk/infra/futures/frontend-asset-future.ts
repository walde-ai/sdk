import { Future, Result } from '@/std';
import { WaldeUsageError } from '@/sdk/domain/errors';
import { AssetPreviewBox } from '@/sdk/domain/entities/asset-preview';
import { AssetPreviewFuture, AssetPreviewParams, AssetPreviewsFuture } from './asset-preview-future';

/**
 * An asset of the site, as `walde.asset(source)` named it. Pure navigation:
 * `previews()` and `preview({ box })` are the resolvable steps, and neither
 * performs any I/O — the site origin is the one the SDK is configured with.
 */
export class FrontendAssetFuture extends Future<never, AssetPreviewParams> {
  constructor(params: AssetPreviewParams) {
    super({ parent: params });
  }

  /** Every rendition of the asset, in ascending box order. */
  previews(): AssetPreviewsFuture {
    return new AssetPreviewsFuture(this.parent);
  }

  /** One rendition of the asset: the box asked for and its absolute address. */
  preview(params: { box: AssetPreviewBox }): AssetPreviewFuture {
    return new AssetPreviewFuture({ ...this.parent, box: params.box });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('FrontendAssetFuture is not directly resolvable — call previews() or preview()');
  }
}
