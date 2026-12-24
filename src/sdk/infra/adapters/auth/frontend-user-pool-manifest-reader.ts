import { type Result, err, ok } from '@/std';
import {
  WaldeConfigurationError,
  type WaldeError,
  WaldeNetworkError,
  toWaldeError,
} from '@/sdk/domain/errors';
import {
  PUBLIC_USER_POOLS_MANIFEST_PATH,
  type UserPoolConfig,
  type UserPoolManifest,
} from '@/sdk/domain/entities/auth/user-pool-config';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import {
  type IUserPoolManifestReader,
  NOT_A_MANIFEST_REASON,
} from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import type { HttpRequestHandler } from '../http-request-handler';
import { UserPoolManifestDtoMapper } from '../../mappers/dto/user-pool-manifest-dto-mapper';

export const NO_USER_POOLS_MESSAGE =
  'This site publishes no user pools. Declare one with `walde user-pool create` and run `walde push` (or `walde dev`).';

function isMissingManifestError(error: unknown): boolean {
  if (!(error instanceof WaldeNetworkError)) {
    return false;
  }
  const statusCode = error.details?.['statusCode'];
  return statusCode === 404 || statusCode === 403;
}

/**
 * Reads `/_walde/manifests/user-pools.json` from the site origin and memoizes
 * the successful result per `WaldeFuture`. Failed reads are not memoized so
 * subsequent resolves retry.
 */
export class FrontendUserPoolManifestReader implements IUserPoolManifestReader {
  private inFlight: Promise<Result<UserPoolManifest, WaldeError>> | null = null;
  private cached: UserPoolManifest | null = null;

  constructor(
    private readonly siteOrigin: SiteOriginSource,
    private readonly httpClient: HttpRequestHandler,
    private readonly mapper: UserPoolManifestDtoMapper,
  ) {}

  peekManifest(): UserPoolManifest | null {
    return this.cached;
  }

  async read(): Promise<Result<UserPoolManifest, WaldeError>> {
    if (this.cached !== null) {
      return ok(this.cached);
    }
    if (this.inFlight !== null) {
      return await this.inFlight;
    }

    const pending = this.fetchAndMap();
    this.inFlight = pending;
    const result = await pending;
    if (result.isOk()) {
      this.cached = result.value;
    } else {
      this.inFlight = null;
    }
    return result;
  }

  async resolvePool(poolName: string | undefined): Promise<Result<UserPoolConfig, WaldeError>> {
    const manifestResult = await this.read();
    if (manifestResult.isErr()) {
      return err(manifestResult.error);
    }

    const manifest = manifestResult.value;
    if (manifest.pools.length === 0) {
      return err(new WaldeConfigurationError(NO_USER_POOLS_MESSAGE));
    }

    if (poolName === undefined) {
      const defaultPool = manifest.pools.find((pool) => pool.default);
      if (defaultPool === undefined) {
        return err(new WaldeConfigurationError(NO_USER_POOLS_MESSAGE));
      }
      return ok(defaultPool);
    }

    const matched = manifest.pools.find((pool) => pool.name === poolName);
    if (matched === undefined) {
      const available = manifest.pools.map((pool) => pool.name).join(', ');
      return err(
        new WaldeConfigurationError(
          `User pool "${poolName}" is not published by this site. Published user pools: ${available}.`,
          { pool: poolName, availablePools: manifest.pools.map((pool) => pool.name) },
        ),
      );
    }

    return ok(matched);
  }

  private async fetchAndMap(): Promise<Result<UserPoolManifest, WaldeError>> {
    const originResult = await this.siteOrigin.origin();
    if (originResult.isErr()) {
      return err(originResult.error);
    }
    const origin = originResult.value;

    let rawDocument: unknown;
    try {
      // A copy the browser kept from before a push may name former pools and paths.
      rawDocument = await this.httpClient.get<unknown>(PUBLIC_USER_POOLS_MANIFEST_PATH, undefined, { cache: 'no-cache' });
    } catch (error) {
      if (isMissingManifestError(error)) {
        return err(new WaldeConfigurationError(NO_USER_POOLS_MESSAGE));
      }
      return err(toWaldeError(error));
    }

    if (rawDocument === null || typeof rawDocument === 'string') {
      return err(
        new WaldeNetworkError(
          `Failed to read user-pools manifest from "${origin}": response was not valid JSON.`,
          new Error('Non-JSON manifest response'),
          { origin, reason: NOT_A_MANIFEST_REASON },
        ),
      );
    }

    try {
      return ok(this.mapper.toDomain({ document: rawDocument, siteOrigin: origin }));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
