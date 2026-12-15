import type { WaldeUserAttributeType } from './user-attribute';
import type { WaldeUserPoolMfa, WaldeUserPoolPasswordPolicy } from './user-pool';

export interface SiteUserPoolGroup {
  readonly name: string;
  readonly terminationProtection: boolean;
}

export interface SiteUserPoolAttribute {
  readonly name: string;
  readonly type: WaldeUserAttributeType;
  readonly required: boolean;
}

/**
 * Summary of one user pool — returned both by the local evaluation chains
 * (`MakeWaldeWorkspace().userPools({ path }).sync()` / `.list()`) and by the
 * deployed platform read (`walde.site({ id }).userPools()`).
 *
 * Deployed reads also populate `region`, `userPoolId`, `clientId`,
 * `createdAt` and `updatedAt`.
 */
export interface SiteUserPool {
  readonly name: string;
  readonly default: boolean;
  readonly selfSignUp: boolean;
  readonly groups: readonly SiteUserPoolGroup[];
  readonly attributes: readonly SiteUserPoolAttribute[];
  readonly passwordPolicy: WaldeUserPoolPasswordPolicy;
  readonly mfa: WaldeUserPoolMfa;
  readonly terminationProtection: boolean;
  readonly region?: string;
  readonly userPoolId?: string;
  readonly clientId?: string;
  readonly createdAt?: string;
  readonly updatedAt?: string;
}
