import { StaticWaldeAdminConfig } from './static-walde-admin-config';
import { WaldeAdminConfigData, PartialWaldeAdminConfigData } from '@/sdk/domain/entities';
import { AwsS3ClientFactory } from '@/sdk/infra/adapters/aws-s3-client-factory';

/**
 * The values the SDK falls back to when neither the caller nor a config
 * file supplies one.
 *
 * They are Gamma's: the environment customers are onboarded into, and the
 * environment the deployed hub at hub.gamma.walde.ai is configured with. They
 * were Production's until that environment was retired on 2026-12-05 (spec
 * issues/2026-12-05-retire-prod-environment), when its API, WebSocket and
 * Cognito pool stopped answering.
 *
 * `WaldeAdminConfigFactory.create` merges these last, after the caller's
 * values, the workspace file and the home file, so they are also what fills
 * a field those leave empty. The five values are the public configuration of
 * a public endpoint, not credentials.
 *
 * `tools/scripts/walde-config.mjs` writes the same values when it is given
 * no stage; the SDK's default-walde-admin-config spec pins the two equal.
 */
export class DefaultWaldeAdminConfig {
  /**
   * Create a StaticWaldeAdminConfig with default values
   */
  public static create(): StaticWaldeAdminConfig {
    const defaultConfig: WaldeAdminConfigData = {
      endpoint: 'https://api.gamma.walde.ai',
      wsEndpoint: 'wss://ws.gamma.walde.ai',
      clientId: '5i4epkjmtbnencauuoa5p6g141',
      region: 'eu-central-1',
      userPoolId: 'eu-central-1_duH9roaQR',
      s3ClientFactory: new AwsS3ClientFactory()
    };

    // Cast to partial for StaticWaldeAdminConfig constructor
    return new StaticWaldeAdminConfig(defaultConfig as PartialWaldeAdminConfigData);
  }
}
