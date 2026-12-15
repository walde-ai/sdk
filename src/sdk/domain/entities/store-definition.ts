import { Result, err, ok } from '@/std';
import { plainIssues, formatIssueList } from '@/sdk/domain/entities/input-issues';
import { WaldeValidationError } from '@/sdk/domain/errors';
import { WaldeStoreSchemaError } from '@/sdk/domain/errors';
import type { WaldeStoreClass } from './store';
import { WaldeStore } from './store';
import type { WaldeStoreVersionClass } from './store-version';

/**
 * The size DynamoDB accepts for one item, the document with its attributes.
 */
export const STORE_DOCUMENT_MAX_BYTES = 400 * 1024;

/**
 * The size DynamoDB accepts for one page of a scan.
 */
export const STORE_PAGE_MAX_BYTES = 1024 * 1024;

/**
 * The size DynamoDB accepts for a key value.
 */
export const STORE_KEY_MAX_BYTES = 1024;

/**
 * The attribute the SDK owns on a store that declares schema versions: the
 * version that wrote the document. No schema declares it; it is written on a
 * `put` and removed before a read validates.
 */
export const SCHEMA_VERSION_ATTRIBUTE = 'schemaVersion';

/**
 * The version classes a store declares, current first, or the `ANY` marker
 * while the store validates nothing.
 */
export type StoreVersions = readonly WaldeStoreVersionClass[] | typeof WaldeStore.ANY;

/**
 * A key as the engine port takes it: the name of the partition key attribute
 * and its string value.
 */
export interface StoreKey {
  readonly name: string;
  readonly value: string;
}

/**
 * The attributes an engine stores for one document: a map of attribute names
 * to JSON values — the document itself, and on a store with schema versions
 * the SDK's `schemaVersion` beside it.
 */
export type StoreAttributes = Record<string, unknown>;

export interface StoreDefinitionParams {
  /** The class the definition was read from: the identity a handler's grant names. */
  readonly storeClass: WaldeStoreClass;
  readonly name: string;
  readonly partitionKey: string;
  readonly terminationProtection: boolean;
  readonly versions: StoreVersions;
}

/** The version a stored document belongs to, and the document as that version's schema parsed it. */
interface SelectedVersion {
  index: number;
  document: unknown;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length;
}

function describeValue(value: unknown): string {
  return JSON.stringify(value) ?? String(value);
}

function withoutSchemaVersion(attributes: StoreAttributes): Record<string, unknown> {
  const { [SCHEMA_VERSION_ATTRIBUTE]: _omitted, ...document } = attributes;
  return document;
}

function declaredVersionNames(versions: readonly WaldeStoreVersionClass[]): string {
  return versions.map((version) => `"${version.schemaVersion}"`).join(', ');
}

/**
 * `StoreDefinition`, the data a store's declaration resolves to. The
 * `StoreDefinitionReader` builds it from a store module at push time or from
 * a store class at run time, so the push and the Lambda validate the same
 * rules in the same code. The entity holds no AWS and no Node code.
 *
 * Beside the settings it carries the three behaviors the data plane needs:
 * `validateKey` checks a key object, `validateWrite` prepares a document for
 * a write against the current schema version, and `resolveRead` turns stored
 * attributes back into the current document type.
 */
export class StoreDefinition {
  public readonly storeClass: WaldeStoreClass;
  public readonly name: string;
  public readonly partitionKey: string;
  public readonly terminationProtection: boolean;
  public readonly versions: StoreVersions;

  constructor(params: StoreDefinitionParams) {
    this.storeClass = params.storeClass;
    this.name = params.name;
    this.partitionKey = params.partitionKey;
    this.terminationProtection = params.terminationProtection;
    this.versions = params.versions;
  }

  /** The declared version classes, or null while the store validates nothing. */
  get schemaVersions(): readonly WaldeStoreVersionClass[] | null {
    return Array.isArray(this.versions) ? this.versions : null;
  }

  /**
   * Check a key object against the partition key: exactly one property,
   * named as the partition key, whose value is a non-empty string of at most
   * 1,024 UTF-8 bytes. Throws `WaldeValidationError` naming the store and
   * the problem.
   */
  validateKey(key: unknown): StoreKey {
    if (!isPlainObject(key)) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires a key object with exactly one property named "${this.partitionKey}".`,
        { store: this.name, partitionKey: this.partitionKey },
      );
    }

    const propertyNames = Object.keys(key);
    if (propertyNames.length !== 1 || propertyNames[0] !== this.partitionKey) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires a key object with exactly one property named "${this.partitionKey}"; received ${propertyNames.length === 0 ? 'no property' : `"${propertyNames.join('", "')}"`}.`,
        { store: this.name, partitionKey: this.partitionKey, received: propertyNames },
      );
    }

    const value = key[this.partitionKey];
    if (typeof value !== 'string' || value.length === 0) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires the key "${this.partitionKey}" to be a non-empty string.`,
        { store: this.name, partitionKey: this.partitionKey },
      );
    }
    if (utf8ByteLength(value) > STORE_KEY_MAX_BYTES) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires the key "${this.partitionKey}" to be at most ${STORE_KEY_MAX_BYTES} UTF-8 bytes; received ${utf8ByteLength(value)}.`,
        { store: this.name, partitionKey: this.partitionKey, bytes: utf8ByteLength(value) },
      );
    }

    return Object.freeze({ name: this.partitionKey, value });
  }

  /**
   * Prepare a document for a write: a plain object, validated against the
   * current schema version when the store declares one, and within the 400 KB
   * limit on its JSON. The returned attributes carry the SDK's
   * `schemaVersion` beside the parsed document on a store with versions.
   *
   * A document that is not a plain object or exceeds the limit is a
   * `WaldeValidationError`; a document the current schema refuses is a
   * `WaldeStoreSchemaError` naming the store, the key and the issues.
   */
  validateWrite(document: unknown): Result<StoreAttributes, WaldeValidationError | WaldeStoreSchemaError> {
    if (!isPlainObject(document)) {
      return err(new WaldeValidationError(
        `Store "${this.name}" requires a document that is a plain object, never an array or another value; received ${document === null ? 'null' : Array.isArray(document) ? 'an array' : typeof document}.`,
        { store: this.name },
      ));
    }

    let attributes: StoreAttributes;
    const versions = this.schemaVersions;
    if (versions === null) {
      attributes = { ...document };
    } else {
      const current = versions[0];
      const parsed = current.schema.safeParse(document);
      if (!parsed.success) {
        const issues = parsed.error?.issues ?? [];
        return err(new WaldeStoreSchemaError(
          `Store "${this.name}" rejected the write of the document keyed ${describeValue(document[this.partitionKey])}: the current schema version "${current.schemaVersion}" does not accept it: ${formatIssueList(issues)}.`,
          { store: this.name, key: document[this.partitionKey], schemaVersion: current.schemaVersion, issues: plainIssues(issues) },
        ));
      }
      attributes = { ...(parsed.data as Record<string, unknown>), [SCHEMA_VERSION_ATTRIBUTE]: current.schemaVersion };
    }

    let json: string;
    try {
      json = JSON.stringify(attributes);
    } catch (error) {
      return err(new WaldeValidationError(
        `Store "${this.name}" requires a document that serializes to JSON: ${error instanceof Error ? error.message : String(error)}.`,
        { store: this.name },
      ));
    }
    const bytes = utf8ByteLength(json);
    if (bytes > STORE_DOCUMENT_MAX_BYTES) {
      return err(new WaldeValidationError(
        `Store "${this.name}" requires a document of at most ${STORE_DOCUMENT_MAX_BYTES} bytes as JSON; received ${bytes}.`,
        { store: this.name, bytes, maxBytes: STORE_DOCUMENT_MAX_BYTES },
      ));
    }

    return ok(attributes);
  }

  /**
   * Turn stored attributes into the current document type. The SDK's
   * `schemaVersion` attribute selects the version; a document without it,
   * written before the store declared schemas, is tried from the oldest
   * version upward; a version the store no longer declares is refused. The
   * chosen version's schema validates the attributes, then each `upgrade`
   * from that version up to the current one runs in turn. A store with `ANY`
   * validates nothing and interprets nothing.
   */
  resolveRead(attributes: StoreAttributes, key: StoreKey): Result<unknown, WaldeStoreSchemaError> {
    if (this.schemaVersions === null) {
      return ok(attributes);
    }

    const selected = this.selectVersion(attributes, key);
    if (selected.isErr()) {
      return err(selected.unwrapErr());
    }

    const start = selected.unwrap();
    let document = start.document;
    for (let index = start.index; index > 0; index -= 1) {
      const upgraded = this.runUpgrade(this.schemaVersions![index], document, key);
      if (upgraded.isErr()) {
        return err(upgraded.unwrapErr());
      }
      document = upgraded.unwrap();
    }

    return ok(document);
  }

  /**
   * The version a stored document belongs to, and the document as that
   * version's schema parsed it: the version its `schemaVersion` names, or —
   * when the attribute is absent — the oldest version whose schema accepts
   * the document. A stored version the store no longer declares, a legacy
   * document no version accepts, and a document its own version refuses are
   * each a `WaldeStoreSchemaError` naming the store and the key.
   */
  private selectVersion(attributes: StoreAttributes, key: StoreKey): Result<SelectedVersion, WaldeStoreSchemaError> {
    const versions = this.schemaVersions!;
    const document = withoutSchemaVersion(attributes);
    const stored = attributes[SCHEMA_VERSION_ATTRIBUTE];
    if (stored !== undefined) {
      const index = versions.findIndex((version) => version.schemaVersion === stored);
      if (index === -1) {
        return err(new WaldeStoreSchemaError(
          `Store "${this.name}" cannot read the document keyed ${describeValue(key.value)}: it was written by the schema version "${describeValue(stored)}", which the store no longer declares. The declared versions are: ${declaredVersionNames(versions)}.`,
          { store: this.name, key: key.value, schemaVersion: stored, declared: versions.map((version) => version.schemaVersion) },
        ));
      }
      const parsed = this.parseWith(versions[index], document, key);
      return parsed.isErr() ? err(parsed.unwrapErr()) : ok({ index, document: parsed.unwrap() });
    }

    for (let index = versions.length - 1; index >= 0; index -= 1) {
      const parsed = versions[index].schema.safeParse(document);
      if (parsed.success) {
        return ok({ index, document: parsed.data });
      }
    }

    return err(new WaldeStoreSchemaError(
      `Store "${this.name}" cannot read the document keyed ${describeValue(key.value)}: it carries no schema version, and none of the declared versions accepts it. The versions tried, oldest first: ${declaredVersionNames([...versions].reverse())}.`,
      { store: this.name, key: key.value, legacy: true },
    ));
  }

  /**
   * Validate a document against one version's schema, refusing it with the
   * issues the way the input validation of a Cloud API lists them.
   */
  private parseWith(version: WaldeStoreVersionClass, document: unknown, key: StoreKey): Result<unknown, WaldeStoreSchemaError> {
    const parsed = version.schema.safeParse(document);
    if (!parsed.success) {
      const issues = parsed.error?.issues ?? [];
      return err(new WaldeStoreSchemaError(
        `Store "${this.name}" cannot read the document keyed ${describeValue(key.value)}: it does not match its schema version "${version.schemaVersion}": ${formatIssueList(issues)}.`,
        { store: this.name, key: key.value, schemaVersion: version.schemaVersion, issues: plainIssues(issues) },
      ));
    }
    return ok(parsed.data);
  }

  /**
   * Run one version's `upgrade`, which turns one of its documents into a
   * document of the version directly above it. An upgrade that throws is a
   * `WaldeStoreSchemaError` naming the version and the key.
   */
  private runUpgrade(version: WaldeStoreVersionClass, document: unknown, key: StoreKey): Result<unknown, WaldeStoreSchemaError> {
    const upgrade = (version as unknown as { upgrade: (document: unknown) => unknown }).upgrade;
    try {
      return ok(upgrade(document));
    } catch (error) {
      return err(new WaldeStoreSchemaError(
        `Store "${this.name}" cannot read the document keyed ${describeValue(key.value)}: the upgrade of the schema version "${version.schemaVersion}" threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}.`,
        { store: this.name, key: key.value, schemaVersion: version.schemaVersion, cause: error instanceof Error ? error.message : String(error) },
      ));
    }
  }
}
