/**
 * Output port for loading the notification configuration a
 * `MakeWaldeCloud` publish resolves against.
 *
 * The port keeps the loading of the topic ARN and tenant id out of the
 * factory: the production source reads the deploy-path-injected
 * environment (`EnvWaldeCloudConfigSource`), while the local dev server
 * injects a sentinel source (`LocalWaldeCloudConfigSource`) so the
 * documented no-argument handler pattern works under `walde dev` without
 * the environment-loading code ever running locally. A source reports
 * `undefined` for a value it does not carry — turning missing
 * configuration into a `WaldeConfigurationError` is the factory's policy,
 * so that error contract has exactly one implementation.
 */

/**
 * The notification configuration loaded from one source. Each field is
 * `undefined` when the source does not carry it.
 */
export interface WaldeCloudLoadedConfig {
  topicArn: string | undefined;
  tenantId: string | undefined;
}

export interface IWaldeCloudConfigSource {
  /**
   * Load the notification configuration from this source.
   */
  load(): WaldeCloudLoadedConfig;
}
