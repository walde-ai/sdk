import { Result, err, ok } from '@/std';
import { WaldeError, WaldeNetworkError, WaldeUnexpectedError, toWaldeError } from '@/sdk/domain/errors';
import { ASSET_MANIFEST_PATH, isMissingAssetManifestStatus } from '@/sdk/domain/entities/asset-manifest';
import { AssetManifestRead, AssetManifestReader } from '@/sdk/domain/ports/out/asset-manifest-reader';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import { FrontendHttpClient } from './frontend-http-client';

/**
 * Reads the public asset manifest through the site-origin HTTP client the
 * frontend content `manifest()` uses. The client raises a `WaldeNetworkError`
 * for every failing status, so the two statuses of a site with no manifest
 * object are read back from it as the absent document. It answers the raw
 * text, or null for an empty body, when the site did not send JSON: that is
 * never an asset manifest, and it fails the read the way a JSON parse fails
 * it on the admin chain.
 */
export class FrontendAssetManifestReader implements AssetManifestReader {
  constructor(
    private readonly siteOrigin: SiteOriginSource,
    private readonly httpClient: FrontendHttpClient
  ) {}

  async read(): Promise<Result<AssetManifestRead, WaldeError>> {
    const origin = await this.siteOrigin.origin();
    if (origin.isErr()) {
      return err(origin.error);
    }
    try {
      const document = await this.httpClient.get<unknown>(ASSET_MANIFEST_PATH);
      if (document === null || typeof document === 'string') {
        return err(
          new WaldeUnexpectedError(
            `Failed to fetch asset manifest on '${origin.value}': the site did not answer a JSON document`,
            new Error('The body is not a JSON document')
          )
        );
      }
      return ok({ kind: 'document', origin: origin.value, document });
    } catch (error) {
      if (isAbsentManifest(error)) {
        return ok({ kind: 'absent', origin: origin.value });
      }
      return err(toWaldeError(error));
    }
  }
}

function isAbsentManifest(error: unknown): boolean {
  if (!(error instanceof WaldeNetworkError)) {
    return false;
  }
  const statusCode = error.details?.['statusCode'];
  return typeof statusCode === 'number' && isMissingAssetManifestStatus(statusCode);
}
