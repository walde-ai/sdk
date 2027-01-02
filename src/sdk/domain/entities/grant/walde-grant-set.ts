import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { findGrantKind, type WaldeGrantKind } from './grant-kinds';
import { WaldeGrant } from './walde-grant';

/**
 * One merged permission entry as `readApiPermissions` and the deploy manifest
 * carry it: kind, resource name, and capabilities in canonical order.
 */
export interface WaldePermissionEntry {
  readonly kind: string;
  readonly name: string;
  readonly capabilities: readonly string[];
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (typeof value === 'string') {
    return JSON.stringify(value);
  }
  if (value === null) {
    return 'null';
  }
  if (value === undefined) {
    return 'undefined';
  }
  if (Array.isArray(value)) {
    return 'an array';
  }
  return typeof value;
}

function resourceClassName(resource: unknown): string {
  if (typeof resource === 'function' && resource.name.length > 0) {
    return resource.name;
  }
  return describeValue(resource);
}

function formatAvailableCalls(kindEntry: WaldeGrantKind): string {
  const calls = kindEntry.capabilities.map((capability): string => {
    const method = kindEntry.capabilityMethod ? kindEntry.capabilityMethod(capability) : capability;
    return `.${method}()`;
  });
  if (calls.length === 2) {
    return `${calls[0]}, ${calls[1]} or both`;
  }
  if (calls.length === 1) {
    return calls[0];
  }
  return calls.join(', ');
}

function compareEntries(left: WaldePermissionEntry, right: WaldePermissionEntry): number {
  if (left.kind !== right.kind) {
    return left.kind < right.kind ? -1 : 1;
  }
  if (left.name !== right.name) {
    return left.name < right.name ? -1 : 1;
  }
  return 0;
}

/**
 * A validated, merged, immutable set of resource grants belonging to one
 * Cloud API handler.
 *
 * Built via `WaldeGrantSet.fromPermissions(permissions, handlerName)`.
 * Answers exact-resource checks for the runtime guard (`covers`,
 * `capabilitiesOf`) and produces the sorted, merged manifest entries
 * (`entries`) for `readApiPermissions`.
 */
export class WaldeGrantSet {
  private readonly capabilitiesByResource: ReadonlyMap<unknown, readonly string[]>;
  private readonly mergedEntries: readonly WaldePermissionEntry[];

  private constructor(
    public readonly handlerName: string,
    capabilitiesByResource: ReadonlyMap<unknown, readonly string[]>,
    mergedEntries: readonly WaldePermissionEntry[],
  ) {
    this.capabilitiesByResource = capabilitiesByResource;
    this.mergedEntries = mergedEntries;
    Object.freeze(this);
  }

  /**
   * Validates a handler's raw `permissions` value and merges grants of the
   * same kind and resource into the union of their capabilities in canonical
   * order. Throws `WaldeConfigurationError` naming the handler on any rule
   * violation.
   */
  static fromPermissions(permissions: unknown, handlerName: string): WaldeGrantSet {
    if (!Array.isArray(permissions)) {
      throw new WaldeConfigurationError(
        `The Cloud API handler ${handlerName} has an invalid "permissions" member: expected an array of grants, received ${describeValue(permissions)}.`,
        { handler: handlerName },
      );
    }

    const byResource = new Map<unknown, { kindEntry: WaldeGrantKind; capabilities: Set<string> }>();
    const byKindAndName = new Map<string, { kindEntry: WaldeGrantKind; name: string; capabilities: Set<string> }>();

    for (const entry of permissions) {
      if (!(entry instanceof WaldeGrant)) {
        const hint = typeof entry === 'function' && entry.name.length > 0
          ? ` Call ${entry.name}.grant() with the capabilities this handler needs.`
          : '';
        throw new WaldeConfigurationError(
          `The Cloud API handler ${handlerName} has an invalid entry in "permissions": expected a grant built with .grant(), received ${describeValue(entry)}.${hint}`,
          { handler: handlerName },
        );
      }

      const kindEntry = findGrantKind(entry.kind);
      if (kindEntry === undefined) {
        throw new WaldeConfigurationError(
          `The Cloud API handler ${handlerName} declares a grant with unknown kind "${String(entry.kind)}".`,
          { handler: handlerName, kind: entry.kind },
        );
      }

      if (!kindEntry.isResource(entry.resource)) {
        throw new WaldeConfigurationError(
          `The Cloud API handler ${handlerName} declares a ${kindEntry.noun} grant for ${describeValue(entry.resource)}, which is not a valid ${kindEntry.noun} class.`,
          { handler: handlerName, kind: entry.kind },
        );
      }

      const rawCapabilities: unknown = entry.capabilities;
      if (!Array.isArray(rawCapabilities) || rawCapabilities.length === 0) {
        const className = kindEntry.grantedBy ?? resourceClassName(entry.resource);
        throw new WaldeConfigurationError(
          `The Cloud API handler ${handlerName} declares an empty grant: ${className}.grant() lists no capability; add ${formatAvailableCalls(kindEntry)}.`,
          { handler: handlerName, kind: entry.kind, resource: className },
        );
      }

      for (const capability of rawCapabilities) {
        if (typeof capability !== 'string' || !kindEntry.capabilities.includes(capability)) {
          const className = kindEntry.grantedBy ?? resourceClassName(entry.resource);
          throw new WaldeConfigurationError(
            `The Cloud API handler ${handlerName} grants unknown capability ${describeValue(capability)} on ${kindEntry.noun} "${className}"; available capabilities are ${kindEntry.capabilities.join(', ')}.`,
            { handler: handlerName, kind: entry.kind, resource: className, capability },
          );
        }
      }

      const name = kindEntry.resourceName(entry.resource);

      let resourceRecord = byResource.get(entry.resource);
      if (resourceRecord === undefined) {
        resourceRecord = { kindEntry, capabilities: new Set<string>() };
        byResource.set(entry.resource, resourceRecord);
      }
      for (const capability of rawCapabilities as readonly string[]) {
        resourceRecord.capabilities.add(capability);
      }

      const compositeKey = `${kindEntry.kind}\0${name}`;
      let nameRecord = byKindAndName.get(compositeKey);
      if (nameRecord === undefined) {
        nameRecord = { kindEntry, name, capabilities: new Set<string>() };
        byKindAndName.set(compositeKey, nameRecord);
      }
      for (const capability of rawCapabilities as readonly string[]) {
        nameRecord.capabilities.add(capability);
      }
    }

    const frozenByResource = new Map<unknown, readonly string[]>();
    for (const [resource, record] of byResource.entries()) {
      const ordered = record.kindEntry.capabilities.filter((capability): boolean =>
        record.capabilities.has(capability),
      );
      frozenByResource.set(resource, Object.freeze(ordered));
    }

    const entriesList: WaldePermissionEntry[] = [];
    for (const record of byKindAndName.values()) {
      const ordered = record.kindEntry.capabilities.filter((capability): boolean =>
        record.capabilities.has(capability),
      );
      entriesList.push(
        Object.freeze({
          kind: record.kindEntry.kind,
          name: record.name,
          capabilities: Object.freeze(ordered),
        }),
      );
    }
    entriesList.sort(compareEntries);

    return new WaldeGrantSet(handlerName, frozenByResource, Object.freeze(entriesList));
  }

  /**
   * Whether this grant set covers `capability` on the exact `resource` class object.
   */
  covers(resource: unknown, capability: string): boolean {
    const granted = this.capabilitiesByResource.get(resource);
    if (granted === undefined) {
      return false;
    }
    return granted.includes(capability);
  }

  /**
   * The canonical, frozen list of capabilities granted on the exact `resource`
   * class object, or an empty frozen list when no grant names it.
   */
  capabilitiesOf(resource: unknown): readonly string[] {
    return this.capabilitiesByResource.get(resource) ?? EMPTY_CAPABILITIES;
  }

  /**
   * The merged, sorted list of permission entries for descriptors and manifests.
   */
  entries(): readonly WaldePermissionEntry[] {
    return this.mergedEntries;
  }
}

const EMPTY_CAPABILITIES: readonly string[] = Object.freeze([]);
