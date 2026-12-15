import type { WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import { STORE_CAPABILITIES, STORE_GRANT_KIND_NAME } from '@/sdk/domain/entities/store-grant';
import {
  USER_POOL_CAPABILITIES,
  USER_POOL_GRANT_KIND_NAME,
} from '@/sdk/domain/entities/user-pool-grant';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

export interface ValidateCloudPermissionsStore {
  readonly name: string;
}

export interface ValidateCloudPermissionsUserPool {
  readonly name: string;
}

export interface ValidateCloudPermissionsApi {
  readonly name: string;
  readonly file: string;
  readonly permissions: readonly WaldePermissionEntry[];
}

/**
 * Pure cross-validation of every handler's declared permissions against the
 * project's defined stores and user pools. Shared by `ReadCloudDescriptor`
 * (on push) and `WaldeDevServer` (on startup) so both apply one rule set.
 *
 * A store or user pool granted twice in one handler is not refused, because
 * grants merge.
 */
export function validateCloudPermissions(
  stores: readonly ValidateCloudPermissionsStore[],
  apis: readonly ValidateCloudPermissionsApi[],
  userPools: readonly ValidateCloudPermissionsUserPool[],
): void {
  const definedStores = new Set(stores.map((store): string => store.name));
  const definedUserPools = new Set(userPools.map((pool): string => pool.name));

  for (const api of apis) {
    for (const entry of api.permissions) {
      if (entry.kind === STORE_GRANT_KIND_NAME) {
        if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the store "${entry.name}" with no capability.`,
            { file: api.file, storeName: entry.name },
          );
        }
        for (const capability of entry.capabilities) {
          if (!(STORE_CAPABILITIES as readonly string[]).includes(capability)) {
            throw new WaldeConfigurationError(
              `The Cloud API file "${api.file}" grants unknown capability "${String(capability)}" on the store "${entry.name}"; available capabilities are ${STORE_CAPABILITIES.join(', ')}.`,
              { file: api.file, storeName: entry.name, capability },
            );
          }
        }
        if (!definedStores.has(entry.name)) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the store "${entry.name}", which the stores directory does not define. Create dev/cloud/src/stores/${entry.name}.ts or remove the grant.`,
            { file: api.file, storeName: entry.name },
          );
        }
      } else if (entry.kind === USER_POOL_GRANT_KIND_NAME) {
        if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the user pool "${entry.name}" with no capability.`,
            { file: api.file, userPoolName: entry.name },
          );
        }
        for (const capability of entry.capabilities) {
          if (!(USER_POOL_CAPABILITIES as readonly string[]).includes(capability)) {
            throw new WaldeConfigurationError(
              `The Cloud API file "${api.file}" grants unknown capability "${String(capability)}" on the user pool "${entry.name}"; available capabilities are ${USER_POOL_CAPABILITIES.join(', ')}.`,
              { file: api.file, userPoolName: entry.name, capability },
            );
          }
        }
        if (!definedUserPools.has(entry.name)) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the user pool "${entry.name}", which the user pools directory does not define. Create dev/cloud/src/user-pools/${entry.name}.ts or remove the grant.`,
            { file: api.file, userPoolName: entry.name },
          );
        }
      }
    }
  }
}
