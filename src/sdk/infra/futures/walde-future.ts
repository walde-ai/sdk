import { Future } from '@/std/domain/entities/future';
import { Result, ok, err } from '@/std/domain/entities/result';
import { FrontendHttpClient } from '@/sdk/infra/adapters/frontend-http-client';
import { ManifestDtoMapper } from '@/sdk/infra/mappers/dto/manifest-dto-mapper';
import { FrontendContentDtoMapper } from '@/sdk/infra/mappers/dto/frontend-content-dto-mapper';
import { ManifestFuture } from './manifest-future';
import { FrontendContentsFuture } from './frontend-contents-future';
import { CloudFuture } from './cloud-api-future';

/**
 * Main Walde future class for frontend SDK operations
 */
export class WaldeFuture extends Future<WaldeFuture, never> {
  constructor(
    private readonly httpClient: FrontendHttpClient,
    private readonly cloudHttpClient: FrontendHttpClient,
    private readonly manifestMapper: ManifestDtoMapper,
    private readonly contentMapper: FrontendContentDtoMapper
  ) {
    super({ parent: undefined as never });
  }

  /**
   * Resolve returns self for method chaining
   */
  async resolve(): Promise<Result<WaldeFuture, any>> {
    return ok(this);
  }

  /**
   * Get manifest - resolves to actual manifest data.
   *
   * The content manifest lives at the consolidated `/_walde/manifests/` prefix on the
   * site origin, not under the content-scoped base, so it is read through the
   * site-origin HTTP client rather than the content-scoped one.
   */
  manifest(): ManifestFuture {
    return new ManifestFuture(this.cloudHttpClient, this.manifestMapper);
  }

  /**
   * Get content operations that require manifest
   */
  contents(): FrontendContentsFuture {
    const manifestFuture = this.manifest();
    return new FrontendContentsFuture(manifestFuture, this.httpClient, this.contentMapper);
  }

  /**
   * Access user-defined cloud API endpoints.
   * Returns a CloudFuture whose api() method exposes all APIs registered
   * via WaldeApiRegistry.
   */
  cloud(): CloudFuture {
    return new CloudFuture(this.cloudHttpClient);
  }
}
