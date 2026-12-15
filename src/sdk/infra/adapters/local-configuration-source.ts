import { Option, none, some } from '@/std';
import type { IConfigurationSource } from '@/sdk/domain/ports/out/configuration-source';

export interface LocalConfigurationSourceParams {
  readonly entries: ReadonlyMap<string, string>;
  readonly localFilePath: string;
  readonly envProvider?: () => NodeJS.ProcessEnv;
}

/**
 * Local development configuration source installed by `WaldeDevServer`.
 *
 * Reads both variables and secrets from the parsed `dev/cloud/.env.local` map
 * first, falling back to `process.env` without ever writing local values into
 * `process.env`. `loadSiteKeys()` is a no-op with zero AWS calls.
 */
export class LocalConfigurationSource implements IConfigurationSource {
  private readonly entries: ReadonlyMap<string, string>;
  public readonly localFilePath: string;
  private readonly envProvider: () => NodeJS.ProcessEnv;

  constructor(params: LocalConfigurationSourceParams) {
    this.entries = params.entries;
    this.localFilePath = params.localFilePath;
    this.envProvider = params.envProvider ?? (() => process.env);
  }

  readVariable(name: string): Option<string> {
    return this.readFromLocalOrEnv(name);
  }

  readSecret(name: string): Option<string> {
    return this.readFromLocalOrEnv(name);
  }

  async loadSiteKeys(): Promise<void> {
    // Local dev never calls AWS Parameter Store.
  }

  private readFromLocalOrEnv(name: string): Option<string> {
    if (this.entries.has(name)) {
      const localValue = this.entries.get(name) ?? '';
      return localValue === '' ? none() : some(localValue);
    }

    const envValue = this.envProvider()[name];
    if (envValue === undefined || envValue === '') {
      return none();
    }
    return some(envValue);
  }
}
