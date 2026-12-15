import type { Option } from '@/std';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/**
 * Runtime configuration source backing `MakeWaldeCloud().variable`,
 * `MakeWaldeCloud().secret`, `MakeWaldeCloud().load()`, and `WaldeApi.env`.
 *
 * Implemented by `LambdaConfigurationSource` in deployed Lambdas and by
 * `LocalConfigurationSource` under `walde dev`.
 */
export interface IConfigurationSource {
  readVariable(name: string): Option<string>;
  readSecret(name: string): Option<string>;
  loadSiteKeys(): Promise<void>;
  /**
   * Optional path to the local `.env.local` file when running under
   * `LocalConfigurationSource`, so missing-value errors name the file.
   */
  readonly localFilePath?: string;
}

class UnsupportedConfigurationSource implements IConfigurationSource {
  readVariable(): Option<string> {
    throw new WaldeConfigurationError(
      'Runtime environment configuration is only available in Node.js (Cloud API Lambda or walde dev).',
    );
  }

  readSecret(): Option<string> {
    throw new WaldeConfigurationError(
      'Runtime environment configuration is only available in Node.js (Cloud API Lambda or walde dev).',
    );
  }

  async loadSiteKeys(): Promise<void> {
    throw new WaldeConfigurationError(
      'Runtime environment configuration is only available in Node.js (Cloud API Lambda or walde dev).',
    );
  }
}

let activeConfigurationSource: IConfigurationSource = new UnsupportedConfigurationSource();

export function getActiveConfigurationSource(): IConfigurationSource {
  return activeConfigurationSource;
}

export function setActiveConfigurationSource(source: IConfigurationSource): void {
  activeConfigurationSource = source;
}
