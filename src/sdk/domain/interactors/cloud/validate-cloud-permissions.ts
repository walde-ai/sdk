import type { WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import { STORE_CAPABILITIES, STORE_GRANT_KIND_NAME } from '@/sdk/domain/entities/store-grant';
import {
  USER_POOL_CAPABILITIES,
  USER_POOL_GRANT_KIND_NAME,
} from '@/sdk/domain/entities/user-pool-grant';
import { CHART_CAPABILITIES, CHART_GRANT_KIND_NAME } from '@/sdk/domain/entities/grant/chart-grant';
import { LEDGER_CAPABILITIES, LEDGER_GRANT_KIND_NAME } from '@/sdk/domain/entities/grant/ledger-grant';
import { FILES_CAPABILITIES, FILES_GRANT_KIND_NAME } from '@/sdk/domain/entities/files-grant';
import { FEED_CAPABILITIES, FEED_GRANT_KIND_NAME } from '@/sdk/domain/entities/feed-grant';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

export interface ValidateCloudPermissionsChart {
  readonly name: string;
}

export interface ValidateCloudPermissionsLedger {
  readonly name: string;
}

export interface ValidateCloudPermissionsFiles {
  readonly name: string;
}

export interface ValidateCloudPermissionsFeed {
  readonly name: string;
}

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
 * project's defined stores, user pools, charts, ledgers, file stores and feeds. Shared by `ReadCloudDescriptor`
 * (on push) and `WaldeDevServer` (on startup) so both apply one rule set.
 *
 * A store or user pool granted twice in one handler is not refused, because
 * grants merge.
 */
export function validateCloudPermissions(
  stores: readonly ValidateCloudPermissionsStore[],
  apis: readonly ValidateCloudPermissionsApi[],
  userPools: readonly ValidateCloudPermissionsUserPool[],
  charts: readonly ValidateCloudPermissionsChart[] = [],
  ledgers: readonly ValidateCloudPermissionsLedger[] = [],
  files: readonly ValidateCloudPermissionsFiles[] = [],
  feeds: readonly ValidateCloudPermissionsFeed[] = [],
): void {
  const definedStores = new Set(stores.map((store): string => store.name));
  const definedCharts = new Set(charts.map((chart): string => chart.name));
  const definedLedgers = new Set(ledgers.map((ledger): string => ledger.name));
  const definedUserPools = new Set(userPools.map((pool): string => pool.name));
  const definedFiles = new Set(files.map((store): string => store.name));
  const definedFeeds = new Set(feeds.map((feed): string => feed.name));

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
      } else if (entry.kind === CHART_GRANT_KIND_NAME) {
        if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the chart "${entry.name}" with no capability.`,
            { file: api.file, chartName: entry.name },
          );
        }
        for (const capability of entry.capabilities) {
          if (!(CHART_CAPABILITIES as readonly string[]).includes(capability)) {
            throw new WaldeConfigurationError(
              `The Cloud API file "${api.file}" grants unknown capability "${String(capability)}" on the chart "${entry.name}"; available capabilities are ${CHART_CAPABILITIES.join(', ')}.`,
              { file: api.file, chartName: entry.name, capability },
            );
          }
        }
        if (!definedCharts.has(entry.name)) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the chart "${entry.name}", which the charts directory does not define. Create dev/cloud/src/charts/${entry.name}.ts or remove the grant.`,
            { file: api.file, chartName: entry.name },
          );
        }
      } else if (entry.kind === LEDGER_GRANT_KIND_NAME) {
        if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the ledger "${entry.name}" with no capability.`,
            { file: api.file, ledgerName: entry.name },
          );
        }
        for (const capability of entry.capabilities) {
          if (!(LEDGER_CAPABILITIES as readonly string[]).includes(capability)) {
            throw new WaldeConfigurationError(
              `The Cloud API file "${api.file}" grants unknown capability "${String(capability)}" on the ledger "${entry.name}"; available capabilities are ${LEDGER_CAPABILITIES.join(', ')}.`,
              { file: api.file, ledgerName: entry.name, capability },
            );
          }
        }
        if (!definedLedgers.has(entry.name)) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the ledger "${entry.name}", which the ledgers directory does not define. Create dev/cloud/src/ledgers/${entry.name}.ts or remove the grant.`,
            { file: api.file, ledgerName: entry.name },
          );
        }
      } else if (entry.kind === FILES_GRANT_KIND_NAME) {
        if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the file store "${entry.name}" with no capability.`,
            { file: api.file, fileStoreName: entry.name },
          );
        }
        for (const capability of entry.capabilities) {
          if (!(FILES_CAPABILITIES as readonly string[]).includes(capability)) {
            throw new WaldeConfigurationError(
              `The Cloud API file "${api.file}" grants unknown capability "${String(capability)}" on the file store "${entry.name}"; available capabilities are ${FILES_CAPABILITIES.join(', ')}.`,
              { file: api.file, fileStoreName: entry.name, capability },
            );
          }
        }
        if (!definedFiles.has(entry.name)) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the file store "${entry.name}", which the files directory does not define. Create dev/cloud/src/files/${entry.name}.ts or remove the grant.`,
            { file: api.file, fileStoreName: entry.name },
          );
        }
      } else if (entry.kind === FEED_GRANT_KIND_NAME) {
        if (!Array.isArray(entry.capabilities) || entry.capabilities.length === 0) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the feed "${entry.name}" with no capability.`,
            { file: api.file, feedName: entry.name },
          );
        }
        for (const capability of entry.capabilities) {
          if (!(FEED_CAPABILITIES as readonly string[]).includes(capability)) {
            throw new WaldeConfigurationError(
              `The Cloud API file "${api.file}" grants unknown capability "${String(capability)}" on the feed "${entry.name}"; available capabilities are ${FEED_CAPABILITIES.join(', ')}.`,
              { file: api.file, feedName: entry.name, capability },
            );
          }
        }
        if (!definedFeeds.has(entry.name)) {
          throw new WaldeConfigurationError(
            `The Cloud API file "${api.file}" grants the feed "${entry.name}", which the feeds directory does not define. Create dev/cloud/src/feeds/${entry.name}.ts or remove the grant.`,
            { file: api.file, feedName: entry.name },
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
