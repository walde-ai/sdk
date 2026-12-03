import {
  IWaldeCloudConfigSource,
  WaldeCloudLoadedConfig,
} from '@/sdk/domain/ports/out/walde-cloud-config-source';

/**
 * Loads the notification configuration from the process environment —
 * the production source. The deploy path (`DeployCloudApis`) injects
 * `WALDE_NOTIFICATION_TOPIC_ARN` and `WALDE_TENANT_ID` into every user
 * Cloud Lambda, so a deployed handler's no-argument `MakeWaldeCloud()`
 * resolves them from here.
 *
 * An empty string is reported as `undefined` (an empty value is a
 * misconfiguration, not a configuration); `MakeWaldeCloud` surfaces a
 * missing value as a `WaldeConfigurationError` at resolve time rather
 * than silently no-opping.
 */
export class EnvWaldeCloudConfigSource implements IWaldeCloudConfigSource {
  load(): WaldeCloudLoadedConfig {
    return {
      topicArn: process.env.WALDE_NOTIFICATION_TOPIC_ARN || undefined,
      tenantId: process.env.WALDE_TENANT_ID || undefined,
    };
  }
}
