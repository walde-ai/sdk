import type { PoolUserStatus } from '@/sdk/domain/entities/pool-user';

/**
 * Untyped user record returned by the admin SDK (`walde.site({ id }).userPool(...)`)
 * and the local workspace chain (`MakeWaldeWorkspace().localUserPool(...)`).
 */
export interface SiteUserSummary {
  readonly id: string;
  readonly username: string;
  readonly email: string;
  readonly emailVerified: boolean;
  readonly name: string;
  readonly status: PoolUserStatus;
  readonly enabled: boolean;
  readonly attributes: Readonly<Record<string, string>>;
  readonly createdAt: string;
  readonly updatedAt: string;
}

export interface SiteUserCreateResult {
  readonly user: SiteUserSummary;
  readonly groups: readonly string[];
}

export interface SiteUserPage {
  readonly items: readonly SiteUserSummary[];
  readonly nextCursor: string;
}

export type SiteUserSelector =
  | { readonly by: 'email'; readonly value: string }
  | { readonly by: 'id'; readonly value: string };

export interface SiteUserPoolCreateRepoInput {
  readonly siteId: string;
  readonly poolName: string;
  readonly email: string;
  readonly name: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly groups: readonly string[];
}

export interface SiteUserPoolListRepoInput {
  readonly siteId: string;
  readonly poolName: string;
  readonly cursor: string;
}

export interface SiteUserPoolGroupRepoInput {
  readonly siteId: string;
  readonly poolName: string;
  readonly user: SiteUserSelector;
  readonly group: string;
}

export interface SiteUserPoolUserRepoInput {
  readonly siteId: string;
  readonly poolName: string;
  readonly user: SiteUserSelector;
}

/**
 * Output port for site user-pool administration over `POST /v1/sites/{id}/user-operations`.
 */
export interface SiteUserPoolRepository {
  create(input: SiteUserPoolCreateRepoInput): Promise<SiteUserCreateResult>;
  list(input: SiteUserPoolListRepoInput): Promise<SiteUserPage>;
  addGroup(input: SiteUserPoolGroupRepoInput): Promise<void>;
  removeGroup(input: SiteUserPoolGroupRepoInput): Promise<void>;
  disable(input: SiteUserPoolUserRepoInput): Promise<void>;
  enable(input: SiteUserPoolUserRepoInput): Promise<void>;
  resetPassword(input: SiteUserPoolUserRepoInput): Promise<void>;
  delete(input: SiteUserPoolUserRepoInput): Promise<void>;
}
