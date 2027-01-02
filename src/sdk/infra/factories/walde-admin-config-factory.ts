import { WaldeAdminConfigData, PartialWaldeAdminConfigData, WaldeAdminConfig } from '@/sdk/domain/entities';
import { StaticWaldeAdminConfig } from '@/sdk/infra/adapters/repositories/static-walde-admin-config';
import { FileWaldeAdminConfig } from '@/sdk/infra/adapters/repositories/file-walde-admin-config';
import { DefaultWaldeAdminConfig } from '@/sdk/infra/adapters/repositories/default-walde-admin-config';
import { WaldeUnexpectedError } from '@/sdk/domain/errors';
import * as path from 'path';
import * as os from 'os';
import * as fs from 'fs';

/** What sets a value of the configuration: the caller, a file of the workspace, a file of the home folder, or the SDK's default. */
export type WaldeAdminConfigSource = 'provided' | 'workspace' | 'home' | 'default';

/** The endpoint of a configuration and where it comes from. */
export interface ResolvedWaldeAdminEndpoint {
  readonly endpoint: string;
  readonly source: WaldeAdminConfigSource;
}

interface ConfigLayer {
  readonly source: WaldeAdminConfigSource;
  readonly config: WaldeAdminConfig;
}

/**
 * Factory for creating complete Walde configuration
 */
export class WaldeAdminConfigFactory {
  private static migrationCompleted = false;

  /**
   * Perform one-time migration from ~/.writer/ to ~/.walde/
   */
  private static performMigration(): void {
    if (this.migrationCompleted) return;

    const homeDir = os.homedir();
    const oldWriterDir = path.join(homeDir, '.writer');
    const newWaldeDir = path.join(homeDir, '.walde');

    if (fs.existsSync(oldWriterDir) && !fs.existsSync(newWaldeDir)) {
      try {
        fs.mkdirSync(newWaldeDir, { recursive: true });

        // Migrate settings.json to walde.json
        const oldSettingsPath = path.join(oldWriterDir, 'settings.json');
        const newWaldePath = path.join(newWaldeDir, 'walde.json');
        if (fs.existsSync(oldSettingsPath)) {
          fs.copyFileSync(oldSettingsPath, newWaldePath);
        }

        // Migrate credentials.json
        const oldCredentialsPath = path.join(oldWriterDir, 'credentials.json');
        const newCredentialsPath = path.join(newWaldeDir, 'credentials.json');
        if (fs.existsSync(oldCredentialsPath)) {
          fs.copyFileSync(oldCredentialsPath, newCredentialsPath);
        }

        console.log('✅ Migrated configuration from ~/.writer/ to ~/.walde/');
      } catch (error) {
        console.warn('⚠️  Migration from ~/.writer/ to ~/.walde/ failed. Please migrate manually.');
      }
    }

    this.migrationCompleted = true;
  }

  /**
   * Get global config from ~/.walde/walde[.stage].json
   */
  private static getHomeConfig(stage?: string): FileWaldeAdminConfig {
    this.performMigration();
    const homeDir = os.homedir();
    const fileName = stage ? `walde.${stage}.json` : 'walde.json';
    const globalWaldeAdminConfigPath = path.join(homeDir, '.walde', fileName);
    return new FileWaldeAdminConfig(globalWaldeAdminConfigPath);
  }

  /**
   * Get workspace config from walde[.stage].json starting from cwd and going up
   */
  private static getWorkspaceConfig(stage?: string): WaldeAdminConfig {
    let currentDir = process.cwd();
    const fileName = stage ? `walde.${stage}.json` : 'walde.json';
    
    while (currentDir !== path.dirname(currentDir)) {
      const waldeConfigPath = path.join(currentDir, fileName);
      const candidate = new FileWaldeAdminConfig(waldeConfigPath);
      const data = candidate.getData();
      if (data.endpoint || data.clientId || data.region) {
        return candidate;
      }
      currentDir = path.dirname(currentDir);
    }
    return new StaticWaldeAdminConfig();
  }

  /**
   * The layers of a configuration in the order they win. The files of a stage
   * are `walde.<stage>.json`; the files without a stage add nothing to them.
   */
  private static layers(providedConfig: PartialWaldeAdminConfigData, stage: string | undefined): readonly ConfigLayer[] {
    return [
      { source: 'provided', config: new StaticWaldeAdminConfig(providedConfig) },
      { source: 'workspace', config: this.getWorkspaceConfig(stage) },
      { source: 'home', config: this.getHomeConfig(stage) },
      { source: 'default', config: DefaultWaldeAdminConfig.create() },
    ];
  }

  /**
   * Load and merge configuration from all sources with stage support.
   *
   * `providedConfig` is the highest-priority layer and is intended to
   * carry environment-variable overrides supplied by the composition
   * root (e.g. the CLI's entry point reading the API endpoint env var).
   * Reading runtime environment values directly inside this factory
   * would couple the SDK library to its runtime environment; instead
   * the caller is expected to pass any env-derived overrides
   * explicitly. This matches the 12-factor principle that environment
   * variables take precedence over file-based configuration.
   */
  public static create(providedConfig: PartialWaldeAdminConfigData = {}, stage?: string): WaldeAdminConfigData {
    const [provided, ...others] = this.layers(providedConfig, stage).map(({ config }) => config);
    const completeConfigResult = others.reduce((merged, config) => merged.merge(config), provided).promote();
    if (completeConfigResult.isErr()) {
      throw new WaldeUnexpectedError(completeConfigResult.unwrapErr(), new Error('Config promotion failed'));
    }

    return completeConfigResult.unwrap();
  }

  /**
   * The endpoint `create` uses for the same input, and the layer that sets it.
   * A caller that talks to a person can say with it that a stage has no
   * endpoint of its own (`default`). The SDK itself prints nothing.
   */
  public static resolveEndpoint(providedConfig: PartialWaldeAdminConfigData, stage: string | undefined): ResolvedWaldeAdminEndpoint {
    for (const { source, config } of this.layers(providedConfig, stage)) {
      const endpoint = config.endpoint ?? null; // a JSON file can hold null, which `merge` skips too
      if (endpoint !== null) {
        return { endpoint, source };
      }
    }
    throw new WaldeUnexpectedError('Missing required configuration: endpoint', new Error('No layer sets an endpoint'));
  }
}
