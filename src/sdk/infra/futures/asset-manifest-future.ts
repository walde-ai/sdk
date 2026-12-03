import { Future } from '@/std/domain/entities/future';
import { Result, ok, err } from '@/std/domain/entities/result';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/** One entry of the site's public asset manifest. */
export interface AssetManifestEntry {
  key: string;
  size: number;
  lastModified: string;
}

/**
 * The resolved asset manifest: every entry plus the site's served base path
 * (the origin-scoped prefix under which every asset is served,
 * `<origin>/_walde/assets`) — the reference form components use.
 */
export interface AssetManifest {
  entries: AssetManifestEntry[];
  basePath: string;
}

interface AssetManifestApiResponse {
  assets: Array<{ key: string; size: number; lastModified: string }>;
}

/**
 * The asset twin of the frontend content `ManifestFuture`: an unauthenticated
 * read of the public `/_walde/manifests/assets.json` on the site origin. A
 * site with no uploaded assets has no manifest object — S3 fronted by
 * CloudFront with Origin Access Control answers 403 (not 404) for a missing
 * key — so both statuses resolve to the empty list, the same rule the hub's
 * asset list applies.
 */
export class AssetManifestFuture extends Future<AssetManifest, never> {
  constructor(
    private readonly sitesRepo: SiteRepository,
    private readonly siteId: string,
    private readonly fetchImpl: typeof globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) =>
      globalThis.fetch(input, init)) as typeof globalThis.fetch,
  ) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<AssetManifest, any>> {
    try {
      const site = await this.sitesRepo.get(this.siteId);
      if (!site.url.isSome()) {
        return err(
          new WaldeConfigurationError(
            `Site '${this.siteId}' has no served origin yet, so its asset manifest cannot be read`,
          ),
        );
      }
      const origin = site.url.value.replace(/\/+$/, '');
      const response = await this.fetchImpl(`${origin}/_walde/manifests/assets.json`, { cache: 'no-cache' });
      if (response.status === 404 || response.status === 403) {
        return ok({ entries: [], basePath: `${origin}/_walde/assets` });
      }
      if (!response.ok) {
        return err(new Error(`Failed to fetch asset manifest: ${response.status}`));
      }
      const data = (await response.json()) as AssetManifestApiResponse;
      const entries = (data.assets ?? []).map((entry) => ({
        key: entry.key,
        size: entry.size,
        lastModified: entry.lastModified,
      }));
      return ok({ entries, basePath: `${origin}/_walde/assets` });
    } catch (error) {
      return err(error);
    }
  }
}
