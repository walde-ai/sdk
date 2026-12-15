import { WaldeConfigurationError } from '@/sdk/domain/errors';
import {
  PUBLIC_USER_POOLS_MANIFEST_API_VERSION,
  type UserPoolAttributeConfig,
  type UserPoolConfig,
  type UserPoolManifest,
} from '@/sdk/domain/entities/auth/user-pool-config';
import type { WaldeUserAttributeType } from '@/sdk/domain/entities/user-attribute';

const VALID_ATTRIBUTE_TYPES: ReadonlySet<string> = new Set<WaldeUserAttributeType>([
  'string',
  'number',
  'boolean',
]);

function requireNonEmptyString(value: unknown, fieldLabel: string): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new WaldeConfigurationError(
      `Invalid user-pools manifest: "${fieldLabel}" must be a non-empty string.`,
      { field: fieldLabel },
    );
  }
  return value;
}

function requireBoolean(value: unknown, fieldLabel: string): boolean {
  if (typeof value !== 'boolean') {
    throw new WaldeConfigurationError(
      `Invalid user-pools manifest: "${fieldLabel}" must be a boolean.`,
      { field: fieldLabel },
    );
  }
  return value;
}

function resolveEndpointUrl(endpoint: string, siteOrigin: string): string {
  try {
    return new URL(endpoint, siteOrigin).toString();
  } catch {
    throw new WaldeConfigurationError(
      `Invalid user-pools manifest: endpoint "${endpoint}" cannot be resolved against site origin "${siteOrigin}".`,
      { endpoint, siteOrigin },
    );
  }
}

function parseAttributes(raw: unknown, poolName: string): readonly UserPoolAttributeConfig[] {
  if (!Array.isArray(raw)) {
    throw new WaldeConfigurationError(
      `Invalid user-pools manifest: pool "${poolName}" must carry an "attributes" array.`,
      { pool: poolName },
    );
  }
  const attributes: UserPoolAttributeConfig[] = [];
  for (let i = 0; i < raw.length; i += 1) {
    const entry = raw[i];
    if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new WaldeConfigurationError(
        `Invalid user-pools manifest: pool "${poolName}" attribute[${i}] must be an object.`,
        { pool: poolName, index: i },
      );
    }
    const record = entry as Record<string, unknown>;
    const name = requireNonEmptyString(record['name'], `pools[${poolName}].attributes[${i}].name`);
    const claim = requireNonEmptyString(record['claim'], `pools[${poolName}].attributes[${i}].claim`);
    const typeRaw = record['type'];
    if (typeof typeRaw !== 'string' || !VALID_ATTRIBUTE_TYPES.has(typeRaw)) {
      throw new WaldeConfigurationError(
        `Invalid user-pools manifest: pool "${poolName}" attribute "${name}" has invalid type "${String(typeRaw)}".`,
        { pool: poolName, attribute: name, type: typeRaw },
      );
    }
    const required = requireBoolean(record['required'], `pools[${poolName}].attributes[${i}].required`);
    attributes.push(
      Object.freeze({
        name,
        claim,
        type: typeRaw as WaldeUserAttributeType,
        required,
      }),
    );
  }
  return Object.freeze(attributes);
}

/**
 * Maps the public `/_walde/manifests/user-pools.json` document into a domain
 * `UserPoolManifest`. Accepts only `apiVersion` `'2026-12-12'`, validates all
 * required fields of every pool entry, resolves origin-relative endpoints
 * against the site origin, ignores `selfSignUp`/`mfa`/`passwordPolicy`, and
 * preserves `apis` verbatim for Part 4.
 */
export class UserPoolManifestDtoMapper {
  toDomain(params: {
    readonly document: unknown;
    readonly siteOrigin: string;
  }): UserPoolManifest {
    const { document, siteOrigin } = params;
    if (document === null || typeof document !== 'object' || Array.isArray(document)) {
      throw new WaldeConfigurationError('Invalid user-pools manifest: expected a JSON object.');
    }

    const record = document as Record<string, unknown>;
    const apiVersion = record['apiVersion'];
    if (apiVersion !== PUBLIC_USER_POOLS_MANIFEST_API_VERSION) {
      throw new WaldeConfigurationError(
        `Unsupported user-pools manifest apiVersion "${String(apiVersion)}". Expected "${PUBLIC_USER_POOLS_MANIFEST_API_VERSION}".`,
        { apiVersion },
      );
    }

    const rawPools = record['pools'];
    if (!Array.isArray(rawPools)) {
      throw new WaldeConfigurationError('Invalid user-pools manifest: "pools" must be an array.');
    }

    const pools: UserPoolConfig[] = [];
    let defaultCount = 0;

    for (let i = 0; i < rawPools.length; i += 1) {
      const entry = rawPools[i];
      if (entry === null || typeof entry !== 'object' || Array.isArray(entry)) {
        throw new WaldeConfigurationError(
          `Invalid user-pools manifest: pools[${i}] must be an object.`,
          { index: i },
        );
      }
      const poolRecord = entry as Record<string, unknown>;
      const name = requireNonEmptyString(poolRecord['name'], `pools[${i}].name`);
      const isDefault = requireBoolean(poolRecord['default'], `pools[${name}].default`);
      if (isDefault) {
        defaultCount += 1;
      }
      const userPoolId = requireNonEmptyString(poolRecord['userPoolId'], `pools[${name}].userPoolId`);
      const clientId = requireNonEmptyString(poolRecord['clientId'], `pools[${name}].clientId`);
      const region = requireNonEmptyString(poolRecord['region'], `pools[${name}].region`);
      const rawEndpoint = requireNonEmptyString(poolRecord['endpoint'], `pools[${name}].endpoint`);
      const endpoint = resolveEndpointUrl(rawEndpoint, siteOrigin);
      const attributes = parseAttributes(poolRecord['attributes'], name);

      pools.push(
        Object.freeze({
          name,
          default: isDefault,
          userPoolId,
          clientId,
          region,
          endpoint,
          attributes,
        }),
      );
    }

    if (pools.length > 0 && defaultCount !== 1) {
      throw new WaldeConfigurationError(
        `Invalid user-pools manifest: expected exactly one default pool, found ${defaultCount}.`,
        { defaultCount },
      );
    }

    const rawApis = record['apis'];
    let apis: Readonly<Record<string, unknown>>;
    if (rawApis === undefined) {
      apis = Object.freeze({});
    } else if (rawApis === null || typeof rawApis !== 'object' || Array.isArray(rawApis)) {
      throw new WaldeConfigurationError('Invalid user-pools manifest: "apis" must be an object.');
    } else {
      apis = Object.freeze({ ...(rawApis as Record<string, unknown>) });
    }

    return Object.freeze({
      pools: Object.freeze(pools),
      apis,
    });
  }
}
