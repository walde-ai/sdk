import { WaldeGrantSet, type WaldePermissionEntry } from '@/sdk/domain/entities/grant/walde-grant-set';
import { isWaldeStoreClass } from '@/sdk/domain/entities/store-definition-reader';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

function legacyAccessToGrantCall(access: unknown): string | null {
  if (access === 'read') {
    return '.read()';
  }
  if (access === 'write') {
    return '.write()';
  }
  if (access === 'read-write') {
    return '.read().write()';
  }
  return null;
}

function buildLegacyReplacement(legacyStores: unknown): string | null {
  if (!Array.isArray(legacyStores) || legacyStores.length === 0) {
    return null;
  }
  const grants: string[] = [];
  for (const entry of legacyStores) {
    if (entry === null || typeof entry !== 'object') {
      return null;
    }
    const candidate = entry as { store?: unknown; access?: unknown };
    if (!isWaldeStoreClass(candidate.store)) {
      return null;
    }
    const call = legacyAccessToGrantCall(candidate.access);
    if (call === null) {
      return null;
    }
    grants.push(`${candidate.store.name}.grant()${call}`);
  }
  return `readonly permissions = [${grants.join(', ')}];`;
}

/**
 * Validate a Cloud API handler instance and return its merged, sorted
 * permission entries (`kind`, `name`, `capabilities`).
 *
 * Called by the push's generated descriptor entry and by `WaldeDevServer` on
 * startup. A duck-typed handler that never extended `WaldeApi` and declares no
 * `permissions` member grants nothing. A handler instance that still carries a
 * `stores` member is refused as a backstop to the legacy source scan.
 */
export function readApiPermissions(api: object): WaldePermissionEntry[] {
  const handlerName = api.constructor?.name ?? 'WaldeApi';

  const legacyStores = (api as { stores?: unknown }).stores;
  if (legacyStores !== undefined) {
    const replacement = buildLegacyReplacement(legacyStores);
    const baseMessage = `The Cloud API handler ${handlerName} declares "stores", which the SDK no longer reads. Delete it and declare readonly permissions instead.`;
    const message = replacement !== null
      ? `${baseMessage} Replace it with: ${replacement}`
      : baseMessage;
    throw new WaldeConfigurationError(message, { handler: handlerName });
  }

  const rawPermissions = (api as { permissions?: unknown }).permissions;
  if (rawPermissions === undefined) {
    return [];
  }

  const grantSet = WaldeGrantSet.fromPermissions(rawPermissions, handlerName);
  return grantSet.entries().map((entry): WaldePermissionEntry =>
    Object.freeze({
      kind: entry.kind,
      name: entry.name,
      capabilities: Object.freeze([...entry.capabilities]),
    }),
  );
}
