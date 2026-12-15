import { Result, err, ok } from '@/std';
import { WaldeError, WaldeNetworkError, toWaldeError } from '@/sdk/domain/errors';
import { ASSET_MANIFEST_PATH, isMissingAssetManifestStatus } from '@/sdk/domain/entities/asset-manifest';
import { AssetManifestRead, AssetManifestReader } from '@/sdk/domain/ports/out/asset-manifest-reader';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import { FetchImplementation } from './http-request-handler';

/**
 * Reads the public asset manifest of a site the admin chain names: the site
 * is read once to learn its origin, then the document is fetched from it.
 * The fetch implementation is injected so tests can stand in for the network.
 */
export class SiteAssetManifestReader implements AssetManifestReader {
  constructor(
    private readonly siteOrigin: SiteOriginSource,
    private readonly fetchImpl: FetchImplementation
  ) {}

  async read(): Promise<Result<AssetManifestRead, WaldeError>> {
    const origin = await this.siteOrigin.origin();
    if (origin.isErr()) {
      return err(origin.error);
    }
    const url = `${origin.value}${ASSET_MANIFEST_PATH}`;
    try {
      const response = await this.fetchImpl(url, { cache: 'no-cache' });
      if (isMissingAssetManifestStatus(response.status)) {
        return ok({ kind: 'absent', origin: origin.value });
      }
      if (!response.ok) {
        return err(
          new WaldeNetworkError(`Failed to fetch asset manifest: ${response.status}`, undefined, {
            statusCode: response.status,
            url,
          })
        );
      }
      return ok({ kind: 'document', origin: origin.value, document: await response.json() });
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
