import { type DeclaredLimit, canonicalDeclaredLimits } from './declared-limit-rules';
import { sha256Hex } from './sha256-hex';

/**
 * The access set of a task, computed by the push to group tasks and again by
 * the platform's manifest reader, which does not trust the grouping. The two
 * packages keep a copy each, held together by the parity test of
 * `packages/api/src/domain/entities/task/__tests__/access-set-parity.test.ts`.
 */

/** One grant of an access set: what a task may do with one resource. */
export interface AccessGrant {
  readonly kind: string;
  readonly name: string;
  readonly capabilities: readonly string[];
}

/**
 * What the role and the secrets of a task's Lambda must allow. Tasks of a
 * `grouped` runtime share a Lambda when their sets are equal, and a shared
 * Lambda is named after its set.
 */
export interface AccessSet {
  /** By kind, then name; the capabilities of each in the order of its kind. */
  readonly permissions: readonly AccessGrant[];
  /** The names of the secrets declared, sorted. */
  readonly secrets: readonly string[];
  /** One canonical string per connector permission, its limits included, sorted. */
  readonly connectors: readonly string[];
}

/** What `accessSetOf` reads of a task. */
export interface AccessDeclarer {
  readonly permissions: readonly AccessGrant[];
  readonly environment?: ReadonlyArray<{ readonly name: string; readonly kind: string }>;
  readonly connectors?: readonly string[];
}

/** The capabilities of each grant kind, in the order the manifest carries them. */
export const ACCESS_CAPABILITY_ORDER: Readonly<Record<string, readonly string[]>> = Object.freeze({
  store: Object.freeze(['read', 'write']),
  'user-pool': Object.freeze(['read', 'invite', 'update-profile', 'manage-groups', 'suspend', 'revoke-sessions', 'reset-password', 'delete', 'link-accounts']),
  chart: Object.freeze(['read', 'manage']),
  ledger: Object.freeze(['read', 'post']),
  files: Object.freeze(['read', 'write']),
  feed: Object.freeze(['publish']),
  case: Object.freeze(['read', 'write', 'manage', 'runs', 'delete']),
  whatsapp: Object.freeze(['send']),
  stripe: Object.freeze(['read', 'write', 'refund']),
  'walde-staff': Object.freeze(['notify']),
  usage: Object.freeze(['read']),
});

/** By UTF-16 code unit, never by locale: the order must be the same on every machine. */
function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}

function sortedUnion(lists: ReadonlyArray<readonly string[]>): string[] {
  return [...new Set(lists.flat())].sort(compare);
}

function sortedCapabilities(kind: string, name: string, capabilities: ReadonlySet<string>): string[] {
  const order = Object.prototype.hasOwnProperty.call(ACCESS_CAPABILITY_ORDER, kind) ? ACCESS_CAPABILITY_ORDER[kind] : undefined;
  const unknown = order === undefined ? undefined : [...capabilities].find((capability) => !order.includes(capability));
  if (order === undefined || unknown !== undefined) {
    throw new Error(`The access set does not know the ${order === undefined ? 'grant kind' : `capability "${unknown}" of the grant kind`} "${kind}" (granted on "${name}").`);
  }
  return order.filter((capability) => capabilities.has(capability));
}

/** The set of several: the grants on one resource joined into one with the capabilities of all, every name once. */
export function mergeAccessSets(sets: readonly AccessSet[]): AccessSet {
  const byResource = new Map<string, { kind: string; name: string; capabilities: Set<string> }>();
  for (const grant of sets.flatMap((set) => set.permissions)) {
    const key = JSON.stringify([grant.kind, grant.name]);
    const merged = byResource.get(key) ?? { kind: grant.kind, name: grant.name, capabilities: new Set<string>() };
    grant.capabilities.forEach((capability) => merged.capabilities.add(capability));
    byResource.set(key, merged);
  }
  return {
    permissions: [...byResource.values()]
      .sort((left, right) => compare(left.kind, right.kind) || compare(left.name, right.name))
      .map(({ kind, name, capabilities }) => ({ kind, name, capabilities: sortedCapabilities(kind, name, capabilities) })),
    secrets: sortedUnion(sets.map((set) => set.secrets)),
    connectors: sortedUnion(sets.map((set) => set.connectors)),
  };
}

/** The access set of one task. Its plain variables and its `auth` rule are no part of it: neither widens what its code may reach. */
export function accessSetOf(task: AccessDeclarer): AccessSet {
  return mergeAccessSets([{
    permissions: task.permissions,
    secrets: (task.environment ?? []).filter((entry) => entry.kind === 'secret').map((entry) => entry.name),
    connectors: task.connectors ?? [],
  }]);
}

/**
 * The text of one connector permission in an access set: JSON without white
 * space, with its members in a fixed order and its limits by parameter. Each tool
 * that a task allows or no longer allows changes the set, and so does each limit,
 * and with it the version of the task.
 */
export function connectorAccessString({ connector, tool, limits }: { readonly connector: string; readonly tool: string; readonly limits: readonly DeclaredLimit[] }): string {
  return JSON.stringify({ connector, tool, limits: canonicalDeclaredLimits(limits) });
}

/**
 * The one text of an access set: its members in a fixed order as JSON
 * without whitespace. A member without an element is left out, so a new kind
 * of access changes no set that does not use it; a set without any is `{}`.
 */
export function canonicalAccessSet(set: AccessSet): string {
  const { permissions, secrets, connectors } = mergeAccessSets([set]);
  return JSON.stringify({
    ...(permissions.length > 0 ? { permissions } : {}),
    ...(secrets.length > 0 ? { secrets } : {}),
    ...(connectors.length > 0 ? { connectors } : {}),
  });
}

/** The SHA-256 of the canonical text, 64 lowercase hexadecimal characters. */
export function accessSetHash(set: AccessSet): string {
  return sha256Hex(canonicalAccessSet(set));
}
