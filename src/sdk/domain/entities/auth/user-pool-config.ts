import type { WaldeUserAttributeType } from '../user-attribute';

export const PUBLIC_USER_POOLS_MANIFEST_API_VERSION = '2026-12-12' as const;
export const PUBLIC_USER_POOLS_MANIFEST_PATH = '/_walde/manifests/user-pools.json' as const;

export interface UserPoolAttributeConfig {
  readonly name: string;
  readonly claim: string;
  readonly type: WaldeUserAttributeType;
  readonly required: boolean;
}

/**
 * One pool entry read from the site's public `/_walde/manifests/user-pools.json`.
 * `endpoint` is already resolved against the site origin.
 */
export interface UserPoolConfig {
  readonly name: string;
  readonly default: boolean;
  readonly userPoolId: string;
  readonly clientId: string;
  readonly region: string;
  readonly endpoint: string;
  readonly attributes: readonly UserPoolAttributeConfig[];
}

/**
 * Parsed public user-pools manifest. Preserves `apis` so Part 4's
 * `SessionCloudApiTokenSource` can read the API-to-pool mapping from the same
 * memoized manifest read.
 */
export interface UserPoolManifest {
  readonly pools: readonly UserPoolConfig[];
  readonly apis: Readonly<Record<string, unknown>>;
}
