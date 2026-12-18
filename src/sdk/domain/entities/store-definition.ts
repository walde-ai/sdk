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

/** One key attribute: its name and its string value. */
export interface StoreKeyAttribute {
  readonly name: string;
  readonly value: string;
}

/**
 * A key as the engine port takes it: the partition key attribute's name and
 * string value, and on a table with a sort key the sort key attribute beside
 * it.
 */
export interface StoreKey extends StoreKeyAttribute {
  readonly sort?: StoreKeyAttribute;
}

/**
 * One global secondary index as the engine port takes it: its name and its
 * key attributes, `sortKey` null when it has none.
 */
export interface StoreIndexDefinition {
  readonly name: string;
  readonly partitionKey: string;
  readonly sortKey: string | null;
}

/**
 * A table as the engine port takes it, in plain data: the resource kind and
 * name the table is named after (`<siteId>-<resourceKind>-<name>`), its key
 * attributes, and its indexes. A store's definition is one; a module kind
 * built on stores describes its internal tables the same way.
 */
export interface StoreTable {
  readonly resourceKind: string;
  readonly name: string;
  readonly partitionKey: string;
  readonly sortKey: string | null;
  readonly indexes: readonly StoreIndexDefinition[];
}

/** The resource kind of a store's table. */
export const STORE_TABLE_RESOURCE_KIND = 'store';

/** The values `update` adds: numbers, or bigints for integers beyond 2^53. */
export type StoreAddValue = number | bigint;

/** An update as the data plane prepares it: the attributes it sets and the ones it adds to. */
export interface StoreUpdateAttributes {
  readonly set: StoreAttributes;
  readonly add: Readonly<Record<string, StoreAddValue>>;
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
  /** The sort key attribute, or null when the store has none. */
  readonly sortKey?: string | null;
  readonly indexes?: readonly StoreIndexDefinition[];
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
  return typeof value === 'bigint' ? `${value}n` : (JSON.stringify(value, bigintReplacer) ?? String(value));
}

/** Serialize bigints as their decimal digits, so a size or a message can be computed for any document. */
export function bigintReplacer(_key: string, value: unknown): unknown {
  return typeof value === 'bigint' ? value.toString() : value;
}

function describeKey(key: StoreKey): string {
  return key.sort === undefined ? describeValue(key.value) : `${describeValue(key.value)} / ${describeValue(key.sort.value)}`;
}

/** The structural slice of an object schema the update validation uses: zod's `shape`. */
type ShapedSchema = { readonly shape?: unknown };
type AttributeSchema = { safeParse(input: unknown): { success: boolean; data?: unknown; error?: { issues?: readonly unknown[] } } };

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
  /** The sort key attribute, or null when the store has none. */
  public readonly sortKey: string | null;
  public readonly indexes: readonly StoreIndexDefinition[];
  public readonly terminationProtection: boolean;
  public readonly versions: StoreVersions;
  public readonly resourceKind = STORE_TABLE_RESOURCE_KIND;

  constructor(params: StoreDefinitionParams) {
    this.storeClass = params.storeClass;
    this.name = params.name;
    this.partitionKey = params.partitionKey;
    this.sortKey = params.sortKey ?? null;
    this.indexes = Object.freeze([...(params.indexes ?? [])]);
    this.terminationProtection = params.terminationProtection;
    this.versions = params.versions;
  }

  /** The store's table, as the engine port takes it. */
  get table(): StoreTable {
    return {
      resourceKind: this.resourceKind,
      name: this.name,
      partitionKey: this.partitionKey,
      sortKey: this.sortKey,
      indexes: this.indexes,
    };
  }

  /** The key attributes of the table, the partition key first. */
  get keyAttributes(): readonly string[] {
    return this.sortKey === null ? [this.partitionKey] : [this.partitionKey, this.sortKey];
  }

  /** The index a name declares, or undefined. */
  indexNamed(name: string): StoreIndexDefinition | undefined {
    return this.indexes.find((index) => index.name === name);
  }

  /** The declared version classes, or null while the store validates nothing. */
  get schemaVersions(): readonly WaldeStoreVersionClass[] | null {
    return Array.isArray(this.versions) ? this.versions : null;
  }

  /**
   * Check a key object against the store's key attributes: exactly the
   * partition key, or the partition and the sort key on a store with one,
   * each a non-empty string of at most 1,024 UTF-8 bytes. Throws
   * `WaldeValidationError` naming the store and the problem.
   */
  validateKey(key: unknown): StoreKey {
    const expected = this.keyAttributes;
    const shape = expected.map((name) => `"${name}"`).join(' and ');
    const noun = expected.length === 1 ? 'exactly one property named' : 'exactly the two properties';
    if (!isPlainObject(key)) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires a key object with ${noun} ${shape}.`,
        { store: this.name, partitionKey: this.partitionKey, sortKey: this.sortKey },
      );
    }

    const propertyNames = Object.keys(key);
    if (propertyNames.length !== expected.length || !expected.every((name) => propertyNames.includes(name))) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires a key object with ${noun} ${shape}; received ${propertyNames.length === 0 ? 'no property' : `"${propertyNames.join('", "')}"`}.`,
        { store: this.name, partitionKey: this.partitionKey, sortKey: this.sortKey, received: propertyNames },
      );
    }

    const partition = this.keyAttribute(this.partitionKey, key[this.partitionKey]);
    if (this.sortKey === null) {
      return Object.freeze(partition);
    }
    return Object.freeze({ ...partition, sort: this.keyAttribute(this.sortKey, key[this.sortKey]) });
  }

  /**
   * The key a document carries in its key attributes, validated as a key.
   * A document that is not a plain object carries none.
   */
  keyOfDocument(document: unknown): StoreKey {
    const source = isPlainObject(document) ? document : {};
    const key: Record<string, unknown> = {};
    for (const name of this.keyAttributes) {
      key[name] = source[name];
    }
    return this.validateKey(key);
  }

  /** Describe a key for a message: its partition value, and its sort value after a slash. */
  describeKey(key: StoreKey): string {
    return describeKey(key);
  }

  private keyAttribute(name: string, value: unknown): StoreKeyAttribute {
    if (typeof value !== 'string' || value.length === 0) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires the key "${name}" to be a non-empty string.`,
        { store: this.name, attribute: name, partitionKey: this.partitionKey, sortKey: this.sortKey },
      );
    }
    if (utf8ByteLength(value) > STORE_KEY_MAX_BYTES) {
      throw new WaldeValidationError(
        `Store "${this.name}" requires the key "${name}" to be at most ${STORE_KEY_MAX_BYTES} UTF-8 bytes; received ${utf8ByteLength(value)}.`,
        { store: this.name, attribute: name, partitionKey: this.partitionKey, sortKey: this.sortKey, bytes: utf8ByteLength(value) },
      );
    }
    return { name, value };
  }

  /**
   * Check the index key attributes a document carries: each one present must
   * be a non-empty string of at most 1,024 UTF-8 bytes, because DynamoDB
   * refuses any other value for an index key. A document without them is
   * simply absent from the index.
   */
  private validateIndexAttributes(attributes: Record<string, unknown>): WaldeValidationError | null {
    for (const index of this.indexes) {
      for (const name of [index.partitionKey, index.sortKey]) {
        if (name === null || !(name in attributes) || attributes[name] === undefined) {
          continue;
        }
        const value = attributes[name];
        if (typeof value !== 'string' || value.length === 0 || utf8ByteLength(value) > STORE_KEY_MAX_BYTES) {
          return new WaldeValidationError(
            `Store "${this.name}" requires the attribute "${name}", a key of the index "${index.name}", to be a non-empty string of at most ${STORE_KEY_MAX_BYTES} UTF-8 bytes when present; received ${describeValue(value)}.`,
            { store: this.name, index: index.name, attribute: name },
          );
        }
      }
    }
    return null;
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
          `Store "${this.name}" rejected the write of the document keyed ${this.describeDocumentKey(document)}: the current schema version "${current.schemaVersion}" does not accept it: ${formatIssueList(issues)}.`,
          { store: this.name, key: document[this.partitionKey], schemaVersion: current.schemaVersion, issues: plainIssues(issues) },
        ));
      }
      attributes = { ...(parsed.data as Record<string, unknown>), [SCHEMA_VERSION_ATTRIBUTE]: current.schemaVersion };
    }

    const indexRefusal = this.validateIndexAttributes(attributes);
    if (indexRefusal !== null) {
      return err(indexRefusal);
    }

    let json: string;
    try {
      json = JSON.stringify(attributes, bigintReplacer);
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
   * Prepare an update: the attributes it sets and the numbers it adds. Both
   * are plain objects of top-level attributes, together naming at least one,
   * none twice, and never a key attribute of the table. An added value is a
   * finite number or a bigint. On a store with schema versions, every
   * attribute must be declared by the current version's object schema, which
   * validates each value set (and each value added, as a number of its type),
   * and the update stamps `schemaVersion`. Throws nothing: answers the
   * refusal.
   */
  validateUpdate(input: { set: unknown; add: unknown }): Result<StoreUpdateAttributes, WaldeValidationError | WaldeStoreSchemaError> {
    const set = input.set ?? {};
    const add = input.add ?? {};
    if (!isPlainObject(set) || !isPlainObject(add)) {
      return err(new WaldeValidationError(
        `Store "${this.name}" requires .set(...) and .add(...) to take plain objects of top-level attributes.`,
        { store: this.name },
      ));
    }
    const setNames = Object.keys(set).filter((name) => set[name] !== undefined);
    const addNames = Object.keys(add);
    if (setNames.length + addNames.length === 0) {
      return err(new WaldeValidationError(
        `Store "${this.name}" requires an update to set or add at least one attribute.`,
        { store: this.name },
      ));
    }
    for (const name of [...setNames, ...addNames]) {
      if (this.keyAttributes.includes(name)) {
        return err(new WaldeValidationError(
          `Store "${this.name}" cannot update the key attribute "${name}": a key never changes; put the document under its new key instead.`,
          { store: this.name, attribute: name },
        ));
      }
      if (name === SCHEMA_VERSION_ATTRIBUTE && this.schemaVersions !== null) {
        return err(new WaldeValidationError(
          `Store "${this.name}" owns the attribute "${SCHEMA_VERSION_ATTRIBUTE}" on a store that declares schemas; an update stamps it.`,
          { store: this.name, attribute: name },
        ));
      }
    }
    const both = setNames.filter((name) => addNames.includes(name));
    if (both.length > 0) {
      return err(new WaldeValidationError(
        `Store "${this.name}" cannot set and add the same attribute in one update: "${both.join('", "')}".`,
        { store: this.name, attributes: both },
      ));
    }
    for (const name of addNames) {
      const value = add[name];
      if (!(typeof value === 'bigint' || (typeof value === 'number' && Number.isFinite(value)))) {
        return err(new WaldeValidationError(
          `Store "${this.name}" requires .add(...) values to be finite numbers or bigints; "${name}" is ${describeValue(value)}.`,
          { store: this.name, attribute: name },
        ));
      }
    }

    const setAttributes: Record<string, unknown> = {};
    for (const name of setNames) {
      setAttributes[name] = set[name];
    }
    const indexRefusal = this.validateIndexAttributes(setAttributes);
    if (indexRefusal !== null) {
      return err(indexRefusal);
    }

    const versions = this.schemaVersions;
    if (versions !== null) {
      const current = versions[0];
      const shape = (current.schema as ShapedSchema).shape;
      if (typeof shape !== 'object' || shape === null) {
        return err(new WaldeStoreSchemaError(
          `Store "${this.name}" cannot validate an update: the current schema version "${current.schemaVersion}" is not an object schema exposing its shape, so its attributes cannot be checked one by one. Use put to replace the document instead.`,
          { store: this.name, schemaVersion: current.schemaVersion },
        ));
      }
      const attributeSchemas = shape as Record<string, AttributeSchema | undefined>;
      const checks: Array<[string, unknown]> = [
        ...setNames.map((name): [string, unknown] => [name, set[name]]),
        ...addNames.map((name): [string, unknown] => [name, add[name]]),
      ];
      for (const [name, value] of checks) {
        const attributeSchema = attributeSchemas[name];
        if (attributeSchema === undefined || typeof attributeSchema.safeParse !== 'function') {
          return err(new WaldeStoreSchemaError(
            `Store "${this.name}" rejected the update: the current schema version "${current.schemaVersion}" declares no attribute "${name}".`,
            { store: this.name, schemaVersion: current.schemaVersion, attribute: name },
          ));
        }
        const parsed = attributeSchema.safeParse(value);
        if (!parsed.success) {
          const issues = (parsed.error?.issues ?? []) as Parameters<typeof formatIssueList>[0];
          return err(new WaldeStoreSchemaError(
            `Store "${this.name}" rejected the update of "${name}": the current schema version "${current.schemaVersion}" does not accept ${describeValue(value)}: ${formatIssueList(issues)}.`,
            { store: this.name, schemaVersion: current.schemaVersion, attribute: name, issues: plainIssues(issues) },
          ));
        }
        if (setNames.includes(name)) {
          setAttributes[name] = parsed.data;
        }
      }
      setAttributes[SCHEMA_VERSION_ATTRIBUTE] = current.schemaVersion;
    }

    const addAttributes: Record<string, StoreAddValue> = {};
    for (const name of addNames) {
      addAttributes[name] = add[name] as StoreAddValue;
    }
    return ok({ set: setAttributes, add: addAttributes });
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
          `Store "${this.name}" cannot read the document keyed ${describeKey(key)}: it was written by the schema version "${describeValue(stored)}", which the store no longer declares. The declared versions are: ${declaredVersionNames(versions)}.`,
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
      `Store "${this.name}" cannot read the document keyed ${describeKey(key)}: it carries no schema version, and none of the declared versions accepts it. The versions tried, oldest first: ${declaredVersionNames([...versions].reverse())}.`,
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
        `Store "${this.name}" cannot read the document keyed ${describeKey(key)}: it does not match its schema version "${version.schemaVersion}": ${formatIssueList(issues)}.`,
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
        `Store "${this.name}" cannot read the document keyed ${describeKey(key)}: the upgrade of the schema version "${version.schemaVersion}" threw ${error instanceof Error ? `${error.name}: ${error.message}` : String(error)}.`,
        { store: this.name, key: key.value, schemaVersion: version.schemaVersion, cause: error instanceof Error ? error.message : String(error) },
      ));
    }
  }

  /** Describe the key a document carries, for a message, whatever it carries. */
  private describeDocumentKey(document: Record<string, unknown>): string {
    const partition = describeValue(document[this.partitionKey]);
    return this.sortKey === null ? partition : `${partition} / ${describeValue(document[this.sortKey])}`;
  }
}
