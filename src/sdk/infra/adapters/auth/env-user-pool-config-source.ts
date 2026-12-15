import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type {
  IUserPoolConfigSource,
  RuntimeUserPoolConfig,
} from '@/sdk/domain/ports/out/user-pool-config-source';

const REQUIRED_FIELDS = ['name', 'userPoolId', 'region', 'issuer', 'clientId'] as const;

/**
 * Parses the `WALDE_USER_POOLS` environment variable once and serves
 * per-pool runtime identifiers (`name`, `userPoolId`, `region`, `issuer`,
 * `clientId`). Refuses a missing, malformed, or incomplete variable with
 * `WaldeConfigurationError`.
 */
export class EnvUserPoolConfigSource implements IUserPoolConfigSource {
  private parsed: ReadonlyMap<string, RuntimeUserPoolConfig> | null = null;

  constructor(private readonly readEnv: () => string | undefined) {}

  getPool(poolName: string): RuntimeUserPoolConfig {
    const map = this.load();
    const config = map.get(poolName);
    if (config === undefined) {
      throw new WaldeConfigurationError(
        `WALDE_USER_POOLS does not contain configuration for user pool '${poolName}'.`,
        { variable: 'WALDE_USER_POOLS', poolName },
      );
    }
    return config;
  }

  private load(): ReadonlyMap<string, RuntimeUserPoolConfig> {
    if (this.parsed !== null) {
      return this.parsed;
    }

    const raw = this.readEnv();
    if (raw === undefined || raw.trim().length === 0) {
      throw new WaldeConfigurationError(
        'WALDE_USER_POOLS is missing or empty. Redeploy the site so the platform injects the user pools configuration.',
        { variable: 'WALDE_USER_POOLS' },
      );
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      throw new WaldeConfigurationError(
        'WALDE_USER_POOLS is not valid JSON.',
        { variable: 'WALDE_USER_POOLS' },
      );
    }

    if (!Array.isArray(decoded)) {
      throw new WaldeConfigurationError(
        'WALDE_USER_POOLS must be a JSON array.',
        { variable: 'WALDE_USER_POOLS' },
      );
    }

    const byName = new Map<string, RuntimeUserPoolConfig>();
    for (let i = 0; i < decoded.length; i += 1) {
      const entry = decoded[i];
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new WaldeConfigurationError(
          `WALDE_USER_POOLS entry at index ${i} must be an object.`,
          { variable: 'WALDE_USER_POOLS', index: i },
        );
      }
      const record = entry as Record<string, unknown>;
      for (const field of REQUIRED_FIELDS) {
        const value = record[field];
        if (typeof value !== 'string' || value.trim().length === 0) {
          throw new WaldeConfigurationError(
            `WALDE_USER_POOLS entry at index ${i} is missing required non-empty string field '${field}'.`,
            { variable: 'WALDE_USER_POOLS', index: i, field },
          );
        }
      }
      const config: RuntimeUserPoolConfig = Object.freeze({
        name: record['name'] as string,
        userPoolId: record['userPoolId'] as string,
        region: record['region'] as string,
        issuer: record['issuer'] as string,
        clientId: record['clientId'] as string,
      });
      byName.set(config.name, config);
    }

    this.parsed = byName;
    return this.parsed;
  }
}
