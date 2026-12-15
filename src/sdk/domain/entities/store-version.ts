import type { WaldeInputSchema, WaldeInputSchemaResult } from './task-input';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/**
 * The upper bound the authoring surface puts on a version's name.
 */
const SCHEMA_VERSION_MAX_LENGTH = 64;

/**
 * The structural type of the schema of the documents one version writes: any
 * object exposing `safeParse`. Zod v3 and v4 schemas both satisfy it, so the
 * SDK never depends on zod — the parse always executes against the zod copy
 * installed in the user's cloud package.
 */
export type WaldeStoreSchema<TDocument> = WaldeInputSchema<TDocument>;

type WaldeStoreResultDocument<TResult> = TResult extends { readonly data?: infer TDocument }
  ? TDocument
  : never;

/**
 * The document type a schema produces, read structurally from the type of its
 * `safeParse` result. A zod schema answers a success or a failure object; the
 * conditional distributes over that union, so the success side contributes its
 * `data` and the failure side contributes nothing. `undefined` is removed
 * because the failure side declares `data` optional (a document is never
 * `undefined`).
 */
export type WaldeStoreSchemaDocument<TSchema> = TSchema extends { safeParse(input: unknown): infer TResult }
  ? Exclude<WaldeStoreResultDocument<TResult>, undefined>
  : never;

/**
 * The static side of any version class: the two settings a version declares,
 * typed widely so a subclass redeclares either with a literal.
 */
export type WaldeStoreVersionClass = {
  readonly schemaVersion: string;
  readonly schema: WaldeStoreSchema<unknown>;
};

/**
 * The document type of a version class, read from the structural type of its
 * `schema` setting.
 */
export type WaldeStoreVersionDocument<T> = T extends { readonly schema: infer TSchema }
  ? WaldeStoreSchemaDocument<TSchema>
  : never;

function refusingSchema(): WaldeStoreSchema<unknown> {
  return Object.freeze({
    safeParse: (): WaldeInputSchemaResult<unknown> => ({ success: false, error: { issues: [] } }),
  });
}

function describePosition(classes: readonly unknown[], index: number): string {
  if (index === 0) {
    return 'the current version (the first class)';
  }
  return `the version at position ${index + 1}`;
}

function readSchemaVersion(version: unknown, classes: readonly unknown[], index: number): string {
  const schemaVersion = (version as { schemaVersion?: unknown }).schemaVersion;
  if (typeof schemaVersion !== 'string' || schemaVersion.length === 0 || schemaVersion.length > SCHEMA_VERSION_MAX_LENGTH) {
    throw new WaldeConfigurationError(
      `WaldeStore.versions: ${describePosition(classes, index)} must declare a schemaVersion that is a non-empty string of at most ${SCHEMA_VERSION_MAX_LENGTH} characters.`,
      { index }
    );
  }
  return schemaVersion;
}

/**
 * Validate a list of version classes, latest first, for code that bypasses
 * the compiler: the deploy path strips types, so the push and the run time
 * both run these rules again. Every refusal names the offending position.
 */
export function assertWaldeStoreVersionChain(classes: readonly unknown[]): void {
  if (classes.length === 0) {
    throw new WaldeConfigurationError(
      'WaldeStore.versions requires at least one version class: the current version, listed first.'
    );
  }

  const seenSchemaVersions = new Map<string, number>();
  classes.forEach((version, index): void => {
    const extendsWaldeStoreVersion = typeof version === 'function'
      && version !== WaldeStoreVersion
      && (version as { prototype?: unknown }).prototype instanceof WaldeStoreVersion;
    if (!extendsWaldeStoreVersion) {
      throw new WaldeConfigurationError(
        `WaldeStore.versions: ${describePosition(classes, index)} must be a class that extends WaldeStoreVersion.`,
        { index }
      );
    }

    const schemaVersion = readSchemaVersion(version, classes, index);
    const firstIndex = seenSchemaVersions.get(schemaVersion);
    if (firstIndex !== undefined) {
      throw new WaldeConfigurationError(
        `WaldeStore.versions: the schemaVersion "${schemaVersion}" must be unique in the list; it is declared at positions ${firstIndex + 1} and ${index + 1}.`,
        { index, firstIndex }
      );
    }
    seenSchemaVersions.set(schemaVersion, index);

    // A class that never redeclares `schema` inherits the base class's
    // refusing schema, so identity with it means "not declared".
    const schema = (version as { schema?: { safeParse?: unknown } }).schema;
    if (schema === WaldeStoreVersion.schema || schema === null || typeof schema !== 'object' || typeof schema.safeParse !== 'function') {
      throw new WaldeConfigurationError(
        `WaldeStore.versions: ${describePosition(classes, index)} ("${schemaVersion}") must declare a schema exposing safeParse.`,
        { index, schemaVersion }
      );
    }

    const hasUpgrade = Object.prototype.hasOwnProperty.call(version, 'upgrade');
    if (index === 0 && hasUpgrade) {
      throw new WaldeConfigurationError(
        'WaldeStore.versions: the current version (the first class) must not declare an upgrade, because nothing is newer.',
        { index }
      );
    }
    if (index > 0 && !hasUpgrade) {
      throw new WaldeConfigurationError(
        `WaldeStore.versions: ${describePosition(classes, index)} ("${schemaVersion}") must declare a static upgrade that turns one of its documents into a document of the version directly above it.`,
        { index, schemaVersion }
      );
    }
    if (index > 0 && typeof (version as { upgrade?: unknown }).upgrade !== 'function') {
      throw new WaldeConfigurationError(
        `WaldeStore.versions: ${describePosition(classes, index)} ("${schemaVersion}") must declare upgrade as a static method.`,
        { index, schemaVersion }
      );
    }
  });
}

/**
 * Base class of every schema version a store declares. A version class
 * redeclares both settings: `schemaVersion` (the string the developer
 * chooses) and `schema` (the zod schema of the documents that version
 * writes). Unless it is the current version it also declares a static
 * `upgrade`, which the base class deliberately omits — a version class adds
 * its own.
 *
 * Both settings are typed widely and initialized to values the reader
 * refuses (the empty string and a schema that accepts nothing), because
 * TypeScript cannot declare a static member abstract.
 */
export class WaldeStoreVersion {
  static readonly schemaVersion: string = '';

  static readonly schema: WaldeStoreSchema<unknown> = refusingSchema();
}
