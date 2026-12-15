import { Future, Result, err } from '@/std';
import { WaldeError } from '@/sdk/domain/errors';
import { AssetManifest } from '@/sdk/domain/entities/asset-manifest';
import { AssetManifestReader } from '@/sdk/domain/ports/out/asset-manifest-reader';
import { AssetManifestDtoMapper } from '@/sdk/infra/mappers/dto/asset-manifest-dto-mapper';

export type { AssetManifest, AssetManifestEntry } from '@/sdk/domain/entities/asset-manifest';

/**
 * The public asset manifest of a site — the asset twin of the frontend
 * content `ManifestFuture`: an unauthenticated read of
 * `/_walde/manifests/assets.json`, answering every asset with the state and
 * pixel size of its preview renditions. A site with no manifest object — S3
 * fronted by CloudFront with Origin Access Control answers 403 for a missing
 * key — resolves to the empty list, the same rule the hub's asset list
 * applies.
 *
 * The read reaches the document through the reader it is given: the
 * site-origin HTTP client on the frontend, where the origin is the configured
 * one; a site read followed by a fetch on the admin chain.
 */
export class AssetManifestFuture extends Future<AssetManifest, never> {
  constructor(
    private readonly reader: AssetManifestReader,
    private readonly mapper: AssetManifestDtoMapper
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<AssetManifest, WaldeError>> {
    const read = await this.reader.read();
    if (read.isErr()) {
      return err(read.error);
    }
    return this.mapper.toDomain(read.value);
  }
}
