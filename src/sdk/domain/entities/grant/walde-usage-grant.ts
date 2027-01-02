import { WaldeGrant } from './walde-grant';
import type { WaldeGrantKind } from './grant-kinds';

/** The grant kind string for usage. The platform has the same names (`packages/api/src/domain/entities/run-usage/run-usage-grant.ts`). */
export const WALDE_USAGE_GRANT_KIND_NAME = 'usage' as const;

/** The name of the one resource of the kind: an account has one usage. */
export const WALDE_USAGE_GRANT_RESOURCE_NAME = 'default' as const;

export type WaldeUsageCapability = 'read';

export const WALDE_USAGE_CAPABILITIES: readonly WaldeUsageCapability[] = Object.freeze(['read']);

/** A frozen grant on the usage of the account, built through `WaldeUsage.grant()`. */
export class WaldeUsageGrant<TCapability extends WaldeUsageCapability> extends WaldeGrant<typeof WALDE_USAGE_GRANT_KIND_NAME, typeof WaldeUsage, TCapability> {
  constructor(capabilities: readonly TCapability[]) {
    super(WALDE_USAGE_GRANT_KIND_NAME, WaldeUsage, [...new Set(capabilities)]);
    Object.freeze(this);
  }

  /** Reads what the runs of agents used, in all projects of the account. */
  read(): WaldeUsageGrant<TCapability | 'read'> {
    return new WaldeUsageGrant<TCapability | 'read'>([...this.capabilities, 'read']);
  }
}

/** What the agents of the account used, as a resource that a task declares access to in its `permissions`. */
export abstract class WaldeUsage {
  static grant(): WaldeUsageGrant<never> {
    return new WaldeUsageGrant<never>([]);
  }
}

/** Registry entry for the `usage` grant kind. */
export const WALDE_USAGE_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: WALDE_USAGE_GRANT_KIND_NAME,
  capabilities: WALDE_USAGE_CAPABILITIES,
  isResource: (value: unknown): boolean => value === WaldeUsage,
  resourceName: (): string => WALDE_USAGE_GRANT_RESOURCE_NAME,
  noun: 'usage',
});
