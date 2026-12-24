import type { Result } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';
import type { UserPoolConfig, UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';

/**
 * `details.reason` of the error of a site that answered the manifest's address
 * with something that is no JSON document. The page of a single-page app is
 * one: Vite serves it when its proxy covers `/_walde/api` alone.
 */
export const NOT_A_MANIFEST_REASON = 'not-a-manifest';

/**
 * Whether the site answered and publishes no manifest this SDK can read: none
 * at all, one it refuses, or a page in its place. Every other failure says
 * nothing about the site.
 */
export function publishesNoManifest(error: WaldeError): boolean {
  return error instanceof WaldeConfigurationError || error.details?.['reason'] === NOT_A_MANIFEST_REASON;
}

/**
 * Reads and memoizes the site's public `/_walde/manifests/user-pools.json`.
 */
export interface IUserPoolManifestReader {
  read(): Promise<Result<UserPoolManifest, WaldeError>>;
  resolvePool(poolName: string | undefined): Promise<Result<UserPoolConfig, WaldeError>>;
  peekManifest(): UserPoolManifest | null;
}
