import { Future } from '@/std/domain/entities/future';
import { Result, ok } from '@/std/domain/entities/result';
import { FrontendHttpClient } from '@/sdk/infra/adapters/frontend-http-client';
import { FrontendAssetManifestReader } from '@/sdk/infra/adapters/frontend-asset-manifest-reader';
import { AssetManifestDtoMapper } from '@/sdk/infra/mappers/dto/asset-manifest-dto-mapper';
import { ManifestDtoMapper } from '@/sdk/infra/mappers/dto/manifest-dto-mapper';
import { FrontendContentDtoMapper } from '@/sdk/infra/mappers/dto/frontend-content-dto-mapper';
import { AssetKeySource, assetKeyOf } from '@/sdk/domain/entities/asset-preview';
import type { DefaultUserPoolName, UserPoolName } from '@/sdk/domain/entities/user-pool-auth-types';
import type { ICloudApiPathSource } from '@/sdk/domain/ports/out/cloud-api-path-source';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import { AssetManifestFuture } from './asset-manifest-future';
import type { AuthDependencies } from './auth-dependencies';
import { AuthFuture } from './auth-future';
import { ManifestFuture } from './manifest-future';
import { FrontendContentsFuture } from './frontend-contents-future';
import { FrontendAssetFuture } from './frontend-asset-future';
import { CloudFuture } from './cloud-api-future';
import type { WaldeFilesName, WaldeRegisteredFiles } from '@/sdk/domain/entities/files-registry';
import { FrontendFilesFuture } from './frontend-files-future';
import type { WaldeFilesAddressOf } from './frontend-files-future';
import { FrontendFilesUploader } from './frontend-files-upload-future';
import type { FrontendFilesUploadDependencies } from './frontend-files-upload-future';
import { feedParamsProblem, type FeedParams } from '@/sdk/domain/entities/feed-address';
import type { WaldeFeedMessage, WaldeFeedName, WaldeNamedFeedParamsArgument } from '@/sdk/domain/entities/feeds-registry';
import { WaldeValidationError } from '@/sdk/domain/errors';
import type { FeedSession } from '@/sdk/domain/interactors/feeds/feed-session';
import { FrontendFeed } from './frontend-feed';

/** What `walde.files(...)` needs: the configured site origin, read with no I/O, and the upload's transport and clock. */
export interface FrontendFilesDependencies extends FrontendFilesUploadDependencies {
  readonly siteOrigin: string;
}

/**
 * Main Walde future class for frontend SDK operations
 */
export class WaldeFuture extends Future<WaldeFuture, never> {
  constructor(
    private readonly httpClient: FrontendHttpClient,
    private readonly cloudHttpClient: FrontendHttpClient,
    private readonly manifestMapper: ManifestDtoMapper,
    private readonly contentMapper: FrontendContentDtoMapper,
    private readonly siteOrigin: SiteOriginSource,
    private readonly authDependencies: AuthDependencies,
    private readonly cloudApiTokenSource: ICloudApiTokenSource,
    private readonly cloudApiPathSource: ICloudApiPathSource,
    private readonly filesDependencies: FrontendFilesDependencies,
    /** The page's one feed session, made at the first subscription. */
    private readonly feedSession: () => FeedSession,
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
   * An asset of the site, by key or as the content part of a `file` or
   * `image` field: the chain whose `previews()` and `preview({ box })` answer
   * where the platform's derived renditions of a PDF live. The addresses are
   * built from the configured site origin, so neither performs any I/O.
   */
  asset(source: AssetKeySource): FrontendAssetFuture {
    return new FrontendAssetFuture({ siteOrigin: this.siteOrigin, assetKey: assetKeyOf(source) });
  }

  /**
   * The site's public asset manifest — the asset twin of `manifest()`: every
   * asset with the state and pixel size of its preview renditions, read
   * through the site-origin HTTP client from the configured origin.
   */
  assets(): AssetManifestFuture {
    return new AssetManifestFuture(
      new FrontendAssetManifestReader(this.siteOrigin, this.cloudHttpClient),
      new AssetManifestDtoMapper()
    );
  }

  /**
   * The site's file stores. `files('<name>')` of a public store answers the
   * address of each file, `url(path)`, on the configured site origin with
   * no I/O; on a private store `url` does not compile. The names come from
   * the generated `WaldeFilesRegistry`. `files()` uploads a file with the
   * upload target a handler minted: `upload(target, file)`.
   */
  files(): FrontendFilesUploader;
  files<TName extends WaldeFilesName>(name: TName): WaldeFilesAddressOf<WaldeRegisteredFiles<TName>>;
  files(name?: string): unknown {
    if (name === undefined) {
      return new FrontendFilesUploader(this.filesDependencies);
    }
    return new FrontendFilesFuture(this.filesDependencies.siteOrigin, name);
  }

  /**
   * One stream of a feed of the site: `feed('<name>')`, with the parameters
   * the feed declares as the second argument when it has any. It makes no
   * request; `.subscribe(listener)` starts to listen. The names come from
   * the generated `WaldeFeedsRegistry`. It throws `WaldeValidationError` for
   * parameters no stream can be named with.
   */
  feed<TName extends WaldeFeedName>(name: TName, ...params: WaldeNamedFeedParamsArgument<TName>): FrontendFeed<WaldeFeedMessage<TName>> {
    const given = (params as readonly [FeedParams?])[0] ?? {};
    const problem = feedParamsProblem(given);
    if (problem !== null) {
      throw new WaldeValidationError(`The feed "${name}" cannot be named with these parameters: ${problem}.`, { feed: name });
    }
    return new FrontendFeed<WaldeFeedMessage<TName>>(this.feedSession, {
      feed: name,
      params: { ...given },
      listeners: { onSync: null, onState: null, onError: null },
    });
  }

  /**
   * Access user-defined cloud API endpoints.
   * Returns a CloudFuture whose api() method exposes all APIs registered
   * via WaldeApiRegistry.
   */
  cloud(): CloudFuture {
    return new CloudFuture(this.cloudHttpClient, this.cloudApiTokenSource, this.cloudApiPathSource);
  }

  /**
   * Access frontend user-pool authentication flows (sign-up, confirmation,
   * SRP sign-in, password recovery, and session management). Call without
   * arguments for the site's default pool, or pass a declared kebab-case pool
   * name.
   */
  auth(): AuthFuture<DefaultUserPoolName>;
  auth<P extends UserPoolName>(pool: P): AuthFuture<P>;
  auth(pool?: string): AuthFuture<any> {
    return new AuthFuture(this.authDependencies, pool);
  }
}
