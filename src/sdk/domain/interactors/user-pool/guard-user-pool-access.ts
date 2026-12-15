import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import {
  USER_POOL_CAPABILITIES,
  USER_POOL_OPERATIONS_TABLE,
  formatUserPoolCapabilityChain,
  type UserPoolCapability,
  type UserPoolOperationName,
} from '@/sdk/domain/entities/user-pool-grant';
import { WaldeUserPoolAccessError } from '@/sdk/domain/errors';

export interface GuardUserPoolAccessInput {
  readonly definition: UserPoolDefinition;
  readonly operation: UserPoolOperationName;
  readonly grants: WaldeGrantSet;
  /**
   * When an operation addresses a user by `id` (`sub`), Cognito requires
   * `ListUsers` (`read`) to resolve `sub` to the stored username alongside
   * the operation's own capability.
   */
  readonly requiresReadForIdLookup: boolean;
}

function requiredCapabilitiesFor(input: GuardUserPoolAccessInput): readonly UserPoolCapability[] {
  const base = USER_POOL_OPERATIONS_TABLE[input.operation].requiredCapabilities;
  if (!input.requiresReadForIdLookup || base.includes('read')) {
    return base;
  }
  return USER_POOL_CAPABILITIES.filter(
    (capability): boolean => capability === 'read' || base.includes(capability),
  );
}

function formatCapabilityNames(capabilities: readonly UserPoolCapability[]): string {
  if (capabilities.length === 1) {
    return capabilities[0];
  }
  if (capabilities.length === 2) {
    return `${capabilities[0]} and ${capabilities[1]}`;
  }
  return capabilities.join(', ');
}

/**
 * Runtime access guard for every backend user-pool operation. Checks the
 * handler's `WaldeGrantSet` against `USER_POOL_OPERATIONS_TABLE` before any
 * engine is resolved or any request leaves the process.
 */
export function guardUserPoolAccess(
  input: GuardUserPoolAccessInput,
): WaldeUserPoolAccessError | null {
  const { definition, operation, grants } = input;
  const required = requiredCapabilitiesFor(input);
  const missing = required.filter(
    (capability): boolean => !grants.covers(definition.poolClass, capability),
  );
  if (missing.length === 0) {
    return null;
  }

  const grantedCapabilities = grants.capabilitiesOf(definition.poolClass) as readonly UserPoolCapability[];
  const methodChain = formatUserPoolCapabilityChain(missing);
  const missingNames = formatCapabilityNames(missing);
  return new WaldeUserPoolAccessError(
    `The Cloud API handler ${grants.handlerName} does not grant ${missingNames} on the user pool "${definition.name}". Add ${definition.poolClass.name}.grant().${methodChain} to its readonly permissions.`,
    {
      handler: grants.handlerName,
      pool: definition.name,
      poolClass: definition.poolClass.name,
      operation,
      missing,
      grantedCapabilities,
    },
  );
}
