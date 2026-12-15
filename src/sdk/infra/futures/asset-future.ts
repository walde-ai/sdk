import { Future, Result, ok, err } from '@/std';

import { AssetUploadCredentialsRepo } from '@/sdk/domain/ports/out/asset-upload-credentials-repo';
import { AssetS3FilesRepoFactory } from '@/sdk/domain/interactors/asset/upload-asset-from-folder';
import { IAssetEventRepo } from '@/sdk/domain/ports/out/asset-event-repo';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import { File } from '@/sdk/domain/entities';
import { AssetPreviewBox } from '@/sdk/domain/entities/asset-preview';
import { SiteRecordOriginSource } from '@/sdk/infra/adapters/site-record-origin-source';
import { AssetPreviewFuture, AssetPreviewsFuture } from './asset-preview-future';

export interface AssetFutureParams {
  parent: any;
  siteId: string;
  assetKey: string;
  /** Reads the site, so that a preview resolve learns the origin its renditions are addressed from. */
  sitesRepo: SiteRepository;
  assetUploadCredentialsRepo: AssetUploadCredentialsRepo;
  s3AssetFilesRepoFactory: AssetS3FilesRepoFactory;
  assetEventRepo: IAssetEventRepo;
  filePath?: string;
}

/**
 * The operation a resolving `AssetFuture` performs. The future is
 * operation-aware (the pattern `SiteFuture` uses): every mutation posts its
 * own asset manifest event through the asset-event repository after the
 * underlying transport step succeeds, so an asset mutated through the SDK is
 * always manifest-visible — `upload` posts the create event after the byte
 * PUT, `delete` and `rename` post their events directly (the platform's
 * manifest repository deletes or copies-and-deletes the underlying object).
 *
 * Beside the mutations, the chain answers where the platform's derived
 * preview renditions of the asset live: `previews()` and `preview({ box })`
 * return their own futures, each reading the site once to learn its origin.
 */
type AssetOperation =
  | { op: 'upload'; path: string }
  | { op: 'delete' }
  | { op: 'rename'; to: string };

export class AssetFuture extends Future<void, AssetFutureParams> {
  private params: AssetFutureParams;
  private operation: AssetOperation | null = null;

  constructor(params: AssetFutureParams) {
    super({ parent: params.parent });
    this.params = params;
  }

  upload(options: { path: string }): AssetFuture {
    const future = new AssetFuture(this.params);
    future.operation = { op: 'upload', path: options.path };
    return future;
  }

  delete(): AssetFuture {
    const future = new AssetFuture(this.params);
    future.operation = { op: 'delete' };
    return future;
  }

  rename(options: { to: string }): AssetFuture {
    const future = new AssetFuture(this.params);
    future.operation = { op: 'rename', to: options.to };
    return future;
  }

  /** Every rendition of the asset, in ascending box order — the frontend chain's `previews()`, on the admin chain. */
  previews(): AssetPreviewsFuture {
    return new AssetPreviewsFuture({ assetKey: this.params.assetKey, siteOrigin: this.siteOrigin() });
  }

  /** One rendition of the asset: the box asked for and its absolute address — the frontend chain's `preview({ box })`, on the admin chain. */
  preview(options: { box: AssetPreviewBox }): AssetPreviewFuture {
    return new AssetPreviewFuture({ assetKey: this.params.assetKey, siteOrigin: this.siteOrigin(), box: options.box });
  }

  async resolve(): Promise<Result<void, Error>> {
    if (this.operation === null) {
      return err(new WaldeUnexpectedError('No asset operation specified', new Error('Call upload, delete, rename, previews, or preview first')));
    }
    try {
      switch (this.operation.op) {
        case 'upload': {
          const { readFile } = await import('fs/promises');
          const content = await readFile(this.operation.path);
          const file = new File(this.params.assetKey, content);
          const credentials = await this.params.assetUploadCredentialsRepo.requestCredentials(this.params.siteId);
          const repo = this.params.s3AssetFilesRepoFactory.create(this.params.siteId);
          await repo.uploadFile(file, credentials);
          // The manifest create event belongs to the upload: an upload that
          // does not register in the manifest is invisible to the asset list
          // and the hub. It is posted only after the byte PUT succeeded.
          await this.params.assetEventRepo.postEvents(this.params.siteId, [
            { op: 'create', payload: { key: this.params.assetKey } },
          ]);
          return ok(undefined);
        }
        case 'delete': {
          await this.params.assetEventRepo.postEvents(this.params.siteId, [
            { op: 'delete', payload: { key: this.params.assetKey } },
          ]);
          return ok(undefined);
        }
        case 'rename': {
          await this.params.assetEventRepo.postEvents(this.params.siteId, [
            { op: 'rename', payload: { oldKey: this.params.assetKey, newKey: this.operation.to } },
          ]);
          return ok(undefined);
        }
        default:
          return err(new WaldeUnexpectedError('Unknown asset operation', new Error(String(this.operation))));
      }
    } catch (error) {
      return err(error instanceof Error ? error : new WaldeUnexpectedError('Unknown error occurred', error as Error));
    }
  }

  private siteOrigin(): SiteOriginSource {
    return new SiteRecordOriginSource(this.params.sitesRepo, this.params.siteId);
  }
}
