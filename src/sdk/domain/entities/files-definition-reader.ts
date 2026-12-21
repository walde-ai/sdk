import { WaldeConfigurationError } from '@/sdk/domain/errors/walde-configuration-error';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from './resource-names';
import { WaldeFiles } from './files';
import { FilesDefinition } from './files-definition';
import { PUBLIC_SAFE_CONTENT_TYPES } from './public-safe-content-types';

const FILES_FILE_EXTENSION = '.ts';
/** The most entries `accept` may list. */
export const FILES_ACCEPT_MAX_ENTRIES = 50;
/** One side of an `accept` entry: 1 to 100 lowercase letters, digits or `!#$&-^_.+`. */
const CONTENT_TYPE_TOKEN = "[a-z0-9!#$&^_.+-]{1,100}";
/** An `accept` entry: a lowercase `type/subtype`, or `type/*`. */
export const FILES_ACCEPT_ENTRY_PATTERN = new RegExp(`^${CONTENT_TYPE_TOKEN}/(?:${CONTENT_TYPE_TOKEN}|\\*)$`);
/** The `accept` entry of `WaldeFiles.ANY_CONTENT_TYPE`. */
const ANY_CONTENT_TYPE_ENTRY = '*/*';

/**
 * The rules the push enforces on a file store file, in the words its
 * refusal messages quote.
 */
const FILES_FILE_RULES: Readonly<Record<number, string>> = Object.freeze({
  1: 'export exactly one class that extends WaldeFiles, by name and never as the default export (the file may also export constants and types)',
  2: 'name the class that extends WaldeFiles as the PascalCase form of the file name, with no suffix',
  3: 'declare access, when it declares it, as WaldeFiles.PRIVATE or WaldeFiles.PUBLIC',
  4: `declare accept as WaldeFiles.ANY_CONTENT_TYPE or a plain array of at most ${FILES_ACCEPT_MAX_ENTRIES} distinct entries, each a lowercase "type/subtype" or "type/*"`,
  5: 'declare maxSizeBytes as an integer from 1 to WaldeFiles.MAX_SIZE_BYTES (5368709120)',
  6: 'declare terminationProtection as WaldeFiles.TERMINATION_PROTECTION_ENABLED or WaldeFiles.TERMINATION_PROTECTION_DISABLED',
  7: 'declare accept, when its access is WaldeFiles.PUBLIC, as a plain array whose every entry is an exact member of WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES',
});

type ReportViolation = (rule: number, detail: string) => WaldeConfigurationError;

interface FilesSettings {
  readonly access: 'private' | 'public';
  readonly accept: readonly string[];
  readonly maxSizeBytes: number;
  readonly terminationProtection: boolean;
}

export function isWaldeFilesClass(value: unknown): value is typeof WaldeFiles {
  return typeof value === 'function'
    && value !== WaldeFiles
    && (value as { prototype?: unknown }).prototype instanceof WaldeFiles;
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'string') {
    return `"${value}"`;
  }
  if (typeof value === 'number') {
    return String(value);
  }
  return Array.isArray(value) ? 'an array' : typeof value;
}

function fileViolation(filePath: string): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `File store file "${filePath}" breaks rule ${rule}: a file store file must ${FILES_FILE_RULES[rule]}. ${detail}`,
    { filePath, rule },
  );
}

function classViolation(filesClass: typeof WaldeFiles): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `File store class "${filesClass.name}" breaks rule ${rule}: a file store must ${FILES_FILE_RULES[rule]}. ${detail}`,
    { filesClass: filesClass.name, rule },
  );
}

function readAccept(value: unknown, report: ReportViolation): readonly string[] {
  if (value === WaldeFiles.ANY_CONTENT_TYPE) {
    return [ANY_CONTENT_TYPE_ENTRY];
  }
  if (!Array.isArray(value)) {
    throw report(4, `accept is ${describeValue(value)}.`);
  }
  if (value.length === 0) {
    throw report(4, 'accept is empty; declare at least one entry, or keep WaldeFiles.ANY_CONTENT_TYPE.');
  }
  if (value.length > FILES_ACCEPT_MAX_ENTRIES) {
    throw report(4, `accept lists ${value.length} entries.`);
  }
  const seen = new Set<string>();
  for (const entry of value) {
    if (typeof entry !== 'string' || (entry !== ANY_CONTENT_TYPE_ENTRY && !FILES_ACCEPT_ENTRY_PATTERN.test(entry))) {
      throw report(4, `The entry ${describeValue(entry)} is not a lowercase "type/subtype" or "type/*".`);
    }
    if (seen.has(entry)) {
      throw report(4, `The entry "${entry}" is listed twice.`);
    }
    seen.add(entry);
  }
  return [...value] as string[];
}

/**
 * The `accept` of a public store: declared on the class itself (never the
 * inherited `WaldeFiles.ANY_CONTENT_TYPE`), and every entry an exact member
 * of the closed list, so the site's origin never serves a type that runs
 * script.
 */
function readPublicAccept(filesClass: typeof WaldeFiles, report: ReportViolation): readonly string[] {
  const declared = Object.prototype.hasOwnProperty.call(filesClass, 'accept');
  const value = (filesClass as unknown as Record<string, unknown>).accept;
  if (!declared || value === WaldeFiles.ANY_CONTENT_TYPE) {
    throw report(7, 'A public file store declares the content types it accepts, such as static readonly accept = [\'image/png\', \'image/jpeg\'].');
  }
  const accept = readAccept(value, report);
  const outside = accept.find((entry): boolean => !PUBLIC_SAFE_CONTENT_TYPES.includes(entry));
  if (outside !== undefined) {
    throw report(7, `The entry "${outside}" is not a member of WaldeFiles.PUBLIC_SAFE_CONTENT_TYPES; a public store accepts no pattern and no type that a browser could run as script.`);
  }
  return accept;
}

function readSettings(filesClass: typeof WaldeFiles, report: ReportViolation): FilesSettings {
  const settings = filesClass as unknown as Record<string, unknown>;
  const access = settings.access;
  if (access !== WaldeFiles.PRIVATE && access !== WaldeFiles.PUBLIC) {
    throw report(3, `access is ${describeValue(access)}.`);
  }
  const accept = access === WaldeFiles.PUBLIC
    ? readPublicAccept(filesClass, report)
    : readAccept(settings.accept, report);
  const maxSizeBytes = settings.maxSizeBytes;
  if (typeof maxSizeBytes !== 'number' || !Number.isInteger(maxSizeBytes) || maxSizeBytes < 1 || maxSizeBytes > WaldeFiles.MAX_SIZE_BYTES) {
    throw report(5, `maxSizeBytes is ${describeValue(maxSizeBytes)}.`);
  }
  const terminationProtection = settings.terminationProtection;
  if (terminationProtection !== true && terminationProtection !== false) {
    throw report(6, `terminationProtection is ${describeValue(terminationProtection)}.`);
  }
  return { access, accept, maxSizeBytes, terminationProtection };
}

function filesNameFromFilePath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  const name = fileName.endsWith(FILES_FILE_EXTENSION) ? fileName.slice(0, -FILES_FILE_EXTENSION.length) : '';
  if (!RESOURCE_NAME_PATTERN.test(name)) {
    throw new WaldeConfigurationError(
      `File store file "${filePath}" breaks the file store name rule: a file store is named by its file, "<name>.ts", where <name> is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash.`,
      { filePath },
    );
  }
  return name;
}

/**
 * `FilesDefinitionReader` turns a file store into data, as
 * `UserPoolDefinitionReader` does for pools. `fromModule` reads a file
 * store file at push time and names the store by its file; `fromClass`
 * reads a class at run time and names it by its class (`ContractScans` is
 * `contract-scans`). Both enforce the seven rules of a file store and throw
 * `WaldeConfigurationError` naming the file or class and the broken rule.
 */
export class FilesDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): FilesDefinition {
    const report = fileViolation(filePath);
    const name = filesNameFromFilePath(filePath);
    const defaultExport = (moduleNamespace as { default?: unknown }).default;
    if (isWaldeFilesClass(defaultExport)) {
      throw report(1, `The file store class "${defaultExport.name}" is the default export; export it by name instead.`);
    }
    const filesClasses = Object.values(moduleNamespace as Record<string, unknown>).filter(isWaldeFilesClass);
    if (filesClasses.length === 0) {
      throw report(1, 'The file exports no class that extends WaldeFiles.');
    }
    if (filesClasses.length > 1) {
      throw report(1, `The file exports ${filesClasses.length} classes that extend WaldeFiles (${filesClasses.map((filesClass): string => `"${filesClass.name}"`).join(', ')}); export exactly one.`);
    }
    const filesClass = filesClasses[0];
    const expected = kebabToPascal(name);
    if (filesClass.name !== expected) {
      throw report(2, `For "${name}.ts" the class must be named "${expected}"; found "${filesClass.name || '(anonymous)'}".`);
    }
    return new FilesDefinition({ filesClass, name, ...readSettings(filesClass, report) });
  }

  fromClass(filesClass: unknown): FilesDefinition {
    if (!isWaldeFilesClass(filesClass)) {
      throw new WaldeConfigurationError(
        `this.cloud().files(...) requires a file store class: a class that extends WaldeFiles, exported by name from a file under dev/cloud/src/files. Received ${describeValue(filesClass)}.`,
      );
    }
    const name = pascalToKebab(filesClass.name);
    if (!RESOURCE_NAME_PATTERN.test(name)) {
      throw new WaldeConfigurationError(
        `this.cloud().files(...) cannot derive a file store name from the class "${filesClass.name || '(anonymous)'}": "${name}" is not one to sixty lowercase letters, digits or dashes that never start or end with a dash.`,
        { filesClass: filesClass.name, fileStoreName: name },
      );
    }
    return new FilesDefinition({ filesClass, name, ...readSettings(filesClass, classViolation(filesClass)) });
  }
}
