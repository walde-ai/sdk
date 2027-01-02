import { STORE_GRANT_KIND } from '../store-grant';
import { CASE_GRANT_KIND } from './case-grant';
import { CHART_GRANT_KIND } from './chart-grant';
import { LEDGER_GRANT_KIND } from './ledger-grant';
import { STRIPE_GRANT_KIND } from './stripe-grant';
import { WALDE_STAFF_GRANT_KIND } from './walde-staff-grant';
import { WALDE_USAGE_GRANT_KIND } from './walde-usage-grant';
import { WHATSAPP_GRANT_KIND } from './whatsapp-grant';
import { FILES_GRANT_KIND } from '../files-grant';
import { FEED_GRANT_KIND } from '../feed-grant';
import {
  USER_POOL_CAPABILITIES,
  USER_POOL_CAPABILITY_METHODS,
  USER_POOL_GRANT_KIND_NAME,
  type UserPoolCapability,
} from '../user-pool-grant';
import {
  UserPoolDefinitionReader,
  isWaldeUserPoolClass,
} from '../user-pool-definition-reader';

/**
 * Metadata for one grant kind in the SDK grant kind registry.
 *
 * Adding a resource kind registers one entry here and nothing else in
 * `WaldeGrantSet` or `readApiPermissions` changes.
 */
export interface WaldeGrantKind {
  /** The wire kind string carried in descriptors and manifests (e.g. `store`). */
  readonly kind: string;
  /** The canonical ordering of capabilities for this kind. */
  readonly capabilities: readonly string[];
  /** Runtime predicate recognizing a valid resource class of this kind. */
  readonly isResource: (value: unknown) => boolean;
  /** Derives the manifest resource name from a validated resource class. */
  readonly resourceName: (resource: unknown) => string;
  /** The human-readable noun used in refusal messages (e.g. `store`, `user pool`). */
  readonly noun: string;
  /** Optional mapping from wire capability name to fluent builder method name. */
  readonly capabilityMethod?: (capability: string) => string;
  /** The class that a project calls `grant()` on, when that is not the resource itself. */
  readonly grantedBy?: string;
}

/**
 * Registry entry for the `user-pool` grant kind.
 */
export const USER_POOL_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: USER_POOL_GRANT_KIND_NAME,
  capabilities: USER_POOL_CAPABILITIES,
  isResource: (value: unknown): boolean => isWaldeUserPoolClass(value),
  resourceName: (resource: unknown): string => new UserPoolDefinitionReader().fromClass(resource).name,
  noun: 'user pool',
  capabilityMethod: (capability: string): string =>
    USER_POOL_CAPABILITY_METHODS[capability as UserPoolCapability] ?? capability,
});

/**
 * Frozen list of all registered grant kinds.
 */
export const GRANT_KINDS: readonly WaldeGrantKind[] = Object.freeze([
  STORE_GRANT_KIND,
  USER_POOL_GRANT_KIND,
  CHART_GRANT_KIND,
  LEDGER_GRANT_KIND,
  FILES_GRANT_KIND,
  FEED_GRANT_KIND,
  CASE_GRANT_KIND,
  WHATSAPP_GRANT_KIND,
  STRIPE_GRANT_KIND,
  WALDE_STAFF_GRANT_KIND,
  WALDE_USAGE_GRANT_KIND,
]);

/**
 * Looks up a grant kind entry by its wire kind string.
 */
export function findGrantKind(kind: string): WaldeGrantKind | undefined {
  return GRANT_KINDS.find((entry): boolean => entry.kind === kind);
}
