import type { Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';
import type { UserPoolConfig, UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';

/**
 * `details.reason` of the error of a site that answered the manifest's address
 * with something that is no JSON document. The page of a single-page app is
 * one: Vite serves it when its proxy covers `/_walde/api` alone.
 */
export const NOT_A_MANIFEST_REASON = 'not-a-manifest';

/**
 * Reads and memoizes the site's public `/_walde/manifests/user-pools.json`.
 */
export interface IUserPoolManifestReader {
  read(): Promise<Result<UserPoolManifest, WaldeError>>;
  resolvePool(poolName: string | undefined): Promise<Result<UserPoolConfig, WaldeError>>;
  peekManifest(): UserPoolManifest | null;
}
