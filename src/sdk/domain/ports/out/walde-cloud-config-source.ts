/**
 * Output port for loading the notification and event configuration a
 * `MakeWaldeCloud` publish resolves against.
 *
 * The port keeps the loading of the topic ARN, the tenant id and the site
 * id out of the factory: the production source reads the
 * deploy-path-injected environment (`EnvWaldeCloudConfigSource`), while the
 * local dev server injects a sentinel source (`LocalWaldeCloudConfigSource`)
 * so the documented no-argument handler pattern works under `walde dev`
 * without the environment-loading code ever running locally. A source
 * reports `undefined` for a value it does not carry — turning missing
 * configuration into a `WaldeConfigurationError` is the factory's policy,
 * so that error contract has exactly one implementation.
 */

/**
 * The notification and event configuration loaded from one source. Each
 * field is `undefined` when the source does not carry it. `siteId` is the
 * site an application event is published for: it is the target of the
 * envelope (`site:<siteId>`), which every subscriber of the site shares.
 */
export interface WaldeCloudLoadedConfig {
  topicArn: string | undefined;
  tenantId: string | undefined;
  siteId: string | undefined;
}

export interface IWaldeCloudConfigSource {
  /**
   * Load the notification and event configuration from this source.
   */
  load(): WaldeCloudLoadedConfig;
}
