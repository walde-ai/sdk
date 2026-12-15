import { type Result, err, ok } from '@/std';
import { WaldeConfigurationError, type WaldeError } from '@/sdk/domain/errors';

const REQUIRED_FIELDS = ['name', 'userPoolId', 'region', 'issuer', 'clientId'] as const;

export interface EnvUserPoolEntry {
  readonly name: string;
  readonly userPoolId: string;
  readonly region: string;
  readonly issuer: string;
  readonly clientId: string;
}

/**
 * Parses `WALDE_USER_POOLS` lazily on first resolution and returns the
 * Cognito identifiers (`userPoolId`, `region`, etc.) for a pool by name.
 */
export class EnvUserPoolDirectory {
  private parsed: ReadonlyMap<string, EnvUserPoolEntry> | null = null;

  constructor(private readonly readEnv: () => string | undefined) {}

  resolve(poolName: string): Result<EnvUserPoolEntry, WaldeError> {
    const loaded = this.load();
    if (loaded.isErr()) {
      return err(loaded.error);
    }

    const entry = loaded.value.get(poolName);
    if (entry === undefined) {
      return err(
        new WaldeConfigurationError(
          `User pool "${poolName}" is not present in WALDE_USER_POOLS. Run "walde push" to deploy this user pool.`,
          { variable: 'WALDE_USER_POOLS', pool: poolName },
        ),
      );
    }

    return ok(entry);
  }

  private load(): Result<ReadonlyMap<string, EnvUserPoolEntry>, WaldeError> {
    if (this.parsed !== null) {
      return ok(this.parsed);
    }

    const raw = this.readEnv();
    if (raw === undefined || raw.trim().length === 0) {
      return err(
        new WaldeConfigurationError(
          'WALDE_USER_POOLS is missing or empty. The deploy path injects WALDE_USER_POOLS into every user Cloud Lambda.',
          { variable: 'WALDE_USER_POOLS' },
        ),
      );
    }

    let decoded: unknown;
    try {
      decoded = JSON.parse(raw);
    } catch {
      return err(
        new WaldeConfigurationError(
          'WALDE_USER_POOLS is malformed JSON. The deploy path injects WALDE_USER_POOLS into every user Cloud Lambda.',
          { variable: 'WALDE_USER_POOLS' },
        ),
      );
    }

    if (!Array.isArray(decoded)) {
      return err(
        new WaldeConfigurationError(
          'WALDE_USER_POOLS must be a JSON array. The deploy path injects WALDE_USER_POOLS into every user Cloud Lambda.',
          { variable: 'WALDE_USER_POOLS' },
        ),
      );
    }

    const byName = new Map<string, EnvUserPoolEntry>();
    for (let i = 0; i < decoded.length; i += 1) {
      const item = decoded[i];
      if (item === null || typeof item !== 'object' || Array.isArray(item)) {
        return err(
          new WaldeConfigurationError(
            `WALDE_USER_POOLS entry at index ${i} must be an object. The deploy path injects WALDE_USER_POOLS into every user Cloud Lambda.`,
            { variable: 'WALDE_USER_POOLS', index: i },
          ),
        );
      }
      const record = item as Record<string, unknown>;
      for (const field of REQUIRED_FIELDS) {
        const value = record[field];
        if (typeof value !== 'string' || value.trim().length === 0) {
          return err(
            new WaldeConfigurationError(
              `WALDE_USER_POOLS entry at index ${i} is missing required non-empty string field "${field}". The deploy path injects WALDE_USER_POOLS into every user Cloud Lambda.`,
              { variable: 'WALDE_USER_POOLS', index: i, field },
            ),
          );
        }
      }
      const entry: EnvUserPoolEntry = Object.freeze({
        name: record['name'] as string,
        userPoolId: record['userPoolId'] as string,
        region: record['region'] as string,
        issuer: record['issuer'] as string,
        clientId: record['clientId'] as string,
      });
      byName.set(entry.name, entry);
    }

    this.parsed = byName;
    return ok(this.parsed);
  }
}
