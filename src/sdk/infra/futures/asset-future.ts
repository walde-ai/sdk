import { Future, Result, ok, err } from '@/std';

import { AssetUploadCredentialsRepo } from '@/sdk/domain/ports/out/asset-upload-credentials-repo';
import { AssetS3FilesRepoFactory } from '@/sdk/domain/interactors/asset/upload-asset-from-folder';
import { IAssetEventRepo } from '@/sdk/domain/ports/out/asset-event-repo';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import { File } from '@/sdk/domain/entities';

export interface AssetFutureParams {
  parent: any;
  siteId: string;
  assetKey: string;
  assetUploadCredentialsRepo: AssetUploadCredentialsRepo;
  s3AssetFilesRepoFactory: AssetS3FilesRepoFactory;
  assetEventRepo: IAssetEventRepo;
  filePath?: string;
}

/**
 * The operation a resolving `AssetFuture` performs. The future is
 * operation-aware (the pattern `SiteFuture` uses): every operation posts its
 * own asset manifest event through the asset-event repository after the
 * underlying transport step succeeds, so an asset mutated through the SDK is
 * always manifest-visible — `upload` posts the create event after the byte
 * PUT, `delete` and `rename` post their events directly (the platform's
 * manifest repository deletes or copies-and-deletes the underlying object).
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

  async resolve(): Promise<Result<void, Error>> {
    if (this.operation === null) {
      return err(new WaldeUnexpectedError('No asset operation specified', new Error('Call upload, delete, or rename first')));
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
}
