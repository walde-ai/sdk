import {
  IWaldeCloudConfigSource,
  WaldeCloudLoadedConfig,
} from '@/sdk/domain/ports/out/walde-cloud-config-source';

/**
 * Loads the notification and event configuration from the process
 * environment — the production source. The deploy path (`DeployCloudApis`)
 * injects `WALDE_NOTIFICATION_TOPIC_ARN`, `WALDE_TENANT_ID` and
 * `WALDE_SITE_ID` into every user Cloud Lambda, so a deployed handler's
 * no-argument `MakeWaldeCloud()` resolves them from here.
 *
 * An empty string is reported as `undefined` (an empty value is a
 * misconfiguration, not a configuration); `MakeWaldeCloud` surfaces a
 * missing topic or tenant as a `WaldeConfigurationError` at resolve time
 * rather than silently no-opping, and an application event surfaces a
 * missing site the same way.
 */
export class EnvWaldeCloudConfigSource implements IWaldeCloudConfigSource {
  load(): WaldeCloudLoadedConfig {
    return {
      topicArn: process.env.WALDE_NOTIFICATION_TOPIC_ARN || undefined,
      tenantId: process.env.WALDE_TENANT_ID || undefined,
      siteId: process.env.WALDE_SITE_ID || undefined,
    };
  }
}
