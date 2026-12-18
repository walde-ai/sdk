import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from './resource-names';
import { WaldeStore } from './store';
import { SCHEMA_VERSION_ATTRIBUTE, StoreDefinition } from './store-definition';
import type { StoreIndexDefinition, StoreVersions } from './store-definition';
import { STORE_INDEX_NAME_PATTERN, STORE_MAX_INDEXES, STORE_NO_SORT_KEY, WaldeStoreIndex } from './store-index';
import { WaldeStoreVersion } from './store-version';
import { assertWaldeStoreVersionChain } from './store-version';

export { kebabToPascal, pascalToKebab } from './resource-names';

/**
 * A store name is the name of its file: one to sixty lowercase letters,
 * digits or dashes, never starting or ending with a dash.
 */
const STORE_NAME_PATTERN = RESOURCE_NAME_PATTERN;

/**
 * A partition key: a letter or an underscore, then letters, digits or
 * underscores, one to sixty-four characters in all.
 */
const PARTITION_KEY_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

const STORE_FILE_EXTENSION = '.ts';
const STORE_CLASS_SUFFIX = 'Store';

/**
 * The eight rules the push enforces on a store file, in the words its refusal
 * messages quote. Rule 4 forbids the removed `read` and `write` settings.
 */
const STORE_FILE_RULES: Readonly<Record<number, string>> = Object.freeze({
  1: 'export exactly one class that extends WaldeStore, by name and never as the default export (the file may also export version classes, constants and types)',
  2: 'name the class that extends WaldeStore as the PascalCase form of the file name followed by "Store"',
  3: 'declare partitionKey as a string of one to sixty-four characters — a letter or an underscore, then letters, digits or underscores — that is not "schemaVersion" when the store declares schemas',
  4: 'declare no read or write setting: a handler grants itself access with <StoreClass>.grant() in its readonly permissions',
  5: 'declare terminationProtection as WaldeStore.TERMINATION_PROTECTION_ENABLED or WaldeStore.TERMINATION_PROTECTION_DISABLED',
  6: 'declare schema as WaldeStore.ANY or as the list WaldeStore.versions(...) builds: version classes, latest first, each with a unique schemaVersion and a schema exposing safeParse, and an upgrade on every class but the first',
  7: 'declare sortKey as WaldeStore.NO_SORT_KEY or as an attribute name following the partitionKey rule, different from partitionKey',
  8: `declare indexes as an object of at most ${STORE_MAX_INDEXES} indexes built with WaldeStore.index(...), each named by one to thirty-two letters or digits starting with a lowercase letter, with key attributes following the partitionKey rule and a sortKey (or WaldeStore.NO_SORT_KEY) different from its partitionKey`,
});

/**
 * Report a broken numbered rule of a store file: builds the refusal that
 * names the subject (the file or the class) and quotes the rule.
 */
type ReportViolation = (rule: number, detail: string) => WaldeConfigurationError;

interface StoreSettings {
  readonly partitionKey: string;
  readonly sortKey: string | null;
  readonly indexes: readonly StoreIndexDefinition[];
  readonly terminationProtection: boolean;
  readonly versions: StoreVersions;
}

export function isWaldeStoreClass(value: unknown): value is typeof WaldeStore {
  return typeof value === 'function'
    && value !== WaldeStore
    && (value as { prototype?: unknown }).prototype instanceof WaldeStore;
}

function isVersionClass(value: unknown): boolean {
  return typeof value === 'function'
    && value !== WaldeStoreVersion
    && (value as { prototype?: unknown }).prototype instanceof WaldeStoreVersion;
}

function hasStaticSettingBelowWaldeStore(storeClass: typeof WaldeStore, setting: 'read' | 'write'): boolean {
  let current: unknown = storeClass;
  while (typeof current === 'function' && current !== WaldeStore) {
    if (Object.prototype.hasOwnProperty.call(current, setting)) {
      return true;
    }
    current = Object.getPrototypeOf(current);
  }
  return false;
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (value === null) {
    return 'null';
  }
  return `${Array.isArray(value) ? 'an array' : typeof value}`;
}

/**
 * The refusal of a file whose name is not a store name: the store is named
 * by its file, so the file name itself is the rule.
 */
function nameViolation(filePath: string, detail: string): WaldeConfigurationError {
  return new WaldeConfigurationError(
    `Store file "${filePath}" breaks the store name rule: a store is named by its file, "<name>.ts", where <name> is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash. ${detail}`,
    { filePath },
  );
}

function fileViolation(filePath: string): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `Store file "${filePath}" breaks rule ${rule}: a store file must ${STORE_FILE_RULES[rule]}. ${detail}`,
    { filePath, rule },
  );
}

function classViolation(storeClass: typeof WaldeStore): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `Store class "${storeClass.name}" breaks rule ${rule}: a store must ${STORE_FILE_RULES[rule]}. ${detail}`,
    { storeClass: storeClass.name, rule },
  );
}

function readSchemaSetting(raw: unknown, report: ReportViolation): StoreVersions {
  if (raw === WaldeStore.ANY) {
    return WaldeStore.ANY;
  }
  if (!Array.isArray(raw)) {
    throw report(6, `Received ${describeValue(raw)} where WaldeStore.ANY or WaldeStore.versions(...) was expected.`);
  }
  if (raw.length === 0) {
    throw report(6, 'The version list is empty: declare the current version first, or WaldeStore.ANY when the store validates nothing.');
  }
  const notVersions = raw.filter((version): boolean => !isVersionClass(version));
  if (notVersions.length > 0) {
    throw report(6, `Every entry must be a class that extends WaldeStoreVersion; received ${notVersions.map(describeValue).join(', ')}.`);
  }
  try {
    assertWaldeStoreVersionChain(raw);
  } catch (error) {
    if (error instanceof WaldeConfigurationError) {
      throw report(6, error.message);
    }
    throw error;
  }
  return raw as readonly (typeof WaldeStoreVersion)[];
}

function isKeyAttributeName(value: unknown, declaresSchemas: boolean): value is string {
  return typeof value === 'string' && PARTITION_KEY_PATTERN.test(value) && !(declaresSchemas && value === SCHEMA_VERSION_ATTRIBUTE);
}

function readSortKeySetting(raw: unknown, partitionKey: string, declaresSchemas: boolean, report: ReportViolation): string | null {
  if (raw === STORE_NO_SORT_KEY) {
    return null;
  }
  if (!isKeyAttributeName(raw, declaresSchemas)) {
    throw report(7, `sortKey ${typeof raw === 'string' ? `"${raw}"` : describeValue(raw)} does not match the pattern${declaresSchemas ? ` or is "${SCHEMA_VERSION_ATTRIBUTE}"` : ''}.`);
  }
  if (raw === partitionKey) {
    throw report(7, `sortKey "${raw}" is also the partitionKey.`);
  }
  return raw;
}

function readIndexesSetting(raw: unknown, declaresSchemas: boolean, report: ReportViolation): StoreIndexDefinition[] {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw report(8, `Received ${describeValue(raw)} where an object of indexes was expected.`);
  }
  const entries = Object.entries(raw as Record<string, unknown>);
  if (entries.length > STORE_MAX_INDEXES) {
    throw report(8, `The store declares ${entries.length} indexes.`);
  }
  return entries.map(([name, index]): StoreIndexDefinition => {
    if (!STORE_INDEX_NAME_PATTERN.test(name)) {
      throw report(8, `The index name "${name}" does not match the pattern.`);
    }
    if (!(index instanceof WaldeStoreIndex)) {
      throw report(8, `The index "${name}" is ${describeValue(index)}; build it with WaldeStore.index({ partitionKey, sortKey }).`);
    }
    if (!isKeyAttributeName(index.partitionKey, declaresSchemas)) {
      throw report(8, `The partitionKey of the index "${name}" does not match the pattern.`);
    }
    const sortKey = index.sortKey === STORE_NO_SORT_KEY ? null : index.sortKey;
    if (sortKey !== null && !isKeyAttributeName(sortKey, declaresSchemas)) {
      throw report(8, `The sortKey of the index "${name}" does not match the pattern.`);
    }
    if (sortKey === index.partitionKey) {
      throw report(8, `The index "${name}" uses "${sortKey}" as both its partitionKey and its sortKey.`);
    }
    return Object.freeze({ name, partitionKey: index.partitionKey, sortKey });
  });
}

function readSettings(storeClass: typeof WaldeStore, report: ReportViolation): StoreSettings {
  const settings = storeClass as unknown as Record<string, unknown>;

  const declaresSchemas = Array.isArray(settings.schema) && settings.schema.length > 0;
  const partitionKey = settings.partitionKey;
  if (typeof partitionKey !== 'string' || !PARTITION_KEY_PATTERN.test(partitionKey)) {
    throw report(3, `partitionKey ${describeValue(partitionKey)} does not match the pattern.`);
  }
  if (partitionKey === SCHEMA_VERSION_ATTRIBUTE && declaresSchemas) {
    throw report(3, `partitionKey must not be "${SCHEMA_VERSION_ATTRIBUTE}": the SDK owns that attribute on a store that declares schemas.`);
  }

  for (const setting of ['read', 'write'] as const) {
    if (hasStaticSettingBelowWaldeStore(storeClass, setting)) {
      throw report(
        4,
        `Found static "${setting}" on "${storeClass.name}": delete it and grant access with ${storeClass.name}.grant() in each handler's readonly permissions.`,
      );
    }
  }

  const terminationProtection = settings.terminationProtection;
  if (terminationProtection !== WaldeStore.TERMINATION_PROTECTION_ENABLED
    && terminationProtection !== WaldeStore.TERMINATION_PROTECTION_DISABLED) {
    throw report(5, `terminationProtection is ${describeValue(terminationProtection)}.`);
  }

  const versions = readSchemaSetting(settings.schema, report);
  return {
    partitionKey,
    sortKey: readSortKeySetting(settings.sortKey, partitionKey, declaresSchemas, report),
    indexes: readIndexesSetting(settings.indexes, declaresSchemas, report),
    terminationProtection: terminationProtection as boolean,
    versions,
  };
}

function storeNameFromFilePath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  if (!fileName.endsWith(STORE_FILE_EXTENSION)) {
    throw nameViolation(filePath, `The file "${fileName}" is not a TypeScript file ("${STORE_FILE_EXTENSION}").`);
  }
  const storeName = fileName.slice(0, -STORE_FILE_EXTENSION.length);
  if (!STORE_NAME_PATTERN.test(storeName)) {
    throw nameViolation(filePath, `The file name "${fileName}" does not match the pattern.`);
  }
  return storeName;
}

function storeNameFromClassName(storeClass: typeof WaldeStore): string {
  const className = storeClass.name;
  if (!className.endsWith(STORE_CLASS_SUFFIX) || className.length <= STORE_CLASS_SUFFIX.length) {
    throw new WaldeConfigurationError(
      `this.cloud().store(...) requires a store class whose name ends with "${STORE_CLASS_SUFFIX}", the PascalCase form of the store name followed by "${STORE_CLASS_SUFFIX}"; received "${className || '(anonymous)'}".`,
      { storeClass: className },
    );
  }
  const storeName = pascalToKebab(className.slice(0, -STORE_CLASS_SUFFIX.length));
  if (!STORE_NAME_PATTERN.test(storeName)) {
    throw new WaldeConfigurationError(
      `this.cloud().store(...) cannot derive a store name from the class "${className}": "${storeName}" is not one to sixty lowercase letters, digits or dashes that never start or end with a dash.`,
      { storeClass: className, storeName },
    );
  }
  return storeName;
}

/**
 * `StoreDefinitionReader` is the single place that turns a store into data.
 * `fromModule` reads a store module at push time, where the file's name is
 * the store's name; `fromClass` reads a store class at run time, where the
 * name comes from the class. Both check the eight rules of a store file and
 * throw `WaldeConfigurationError` naming the file or the class and the rule.
 */
export class StoreDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): StoreDefinition {
    const report = fileViolation(filePath);
    const storeName = storeNameFromFilePath(filePath);

    const exports = Object.values(moduleNamespace as Record<string, unknown>);
    const defaultExport = (moduleNamespace as { default?: unknown }).default;
    if (isWaldeStoreClass(defaultExport)) {
      throw report(1, `The store class "${defaultExport.name}" is the default export; export it by name instead.`);
    }
    const storeClasses = exports.filter(isWaldeStoreClass);
    if (storeClasses.length === 0) {
      throw report(1, 'The file exports no class that extends WaldeStore.');
    }
    if (storeClasses.length > 1) {
      throw report(1, `The file exports ${storeClasses.length} classes that extend WaldeStore (${storeClasses.map((storeClass): string => `"${storeClass.name}"`).join(', ')}); export exactly one.`);
    }

    const storeClass = storeClasses[0];
    const expectedClassName = `${kebabToPascal(storeName)}${STORE_CLASS_SUFFIX}`;
    if (storeClass.name !== expectedClassName) {
      throw report(2, `For "${storeName}.ts" the class must be named "${expectedClassName}"; found "${storeClass.name || '(anonymous)'}".`);
    }

    const settings = readSettings(storeClass, report);
    return new StoreDefinition({
      storeClass,
      name: storeName,
      partitionKey: settings.partitionKey,
      sortKey: settings.sortKey,
      indexes: settings.indexes,
      terminationProtection: settings.terminationProtection,
      versions: settings.versions,
    });
  }

  fromClass(storeClass: unknown): StoreDefinition {
    if (!isWaldeStoreClass(storeClass)) {
      throw new WaldeConfigurationError(
        `this.cloud().store(...) requires a store class: a class that extends WaldeStore, exported by name from a file under dev/cloud/src/stores. Received ${describeValue(storeClass)}.`,
      );
    }
    const storeName = storeNameFromClassName(storeClass);
    const settings = readSettings(storeClass, classViolation(storeClass));
    return new StoreDefinition({
      storeClass,
      name: storeName,
      partitionKey: settings.partitionKey,
      sortKey: settings.sortKey,
      indexes: settings.indexes,
      terminationProtection: settings.terminationProtection,
      versions: settings.versions,
    });
  }
}
