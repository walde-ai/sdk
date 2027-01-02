import { cloudSourcePathOf } from './cloud-source-path';
import { RESOURCE_NAME_PATTERN, kebabToPascal } from './resource-names';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

const SOURCE_FILE_EXTENSION = '.ts';

/** What the message of a file that does not load says before the module's own error. */
export const FILE_NOT_LOADED = 'The file cannot be loaded';

/** What `readClassOfFile` needs of a module that holds one class of a kind. */
export interface ReadClassOfFileInput<TClass> {
  readonly moduleNamespace: object;
  readonly filePath: string;
  /** The base class the file's class extends, as the messages name it. */
  readonly baseClassName: string;
  readonly isClass: (value: unknown) => value is TClass;
  /** What the directory holds, for one in which projects may keep other files; a refusal of such a file ends with it. */
  readonly directoryRule?: string;
}

/** An error of a file of the cloud code: the message starts with the file, relative to the project. */
export function cloudFileError(filePath: string, message: string): WaldeConfigurationError {
  return new WaldeConfigurationError(`${cloudSourcePathOf(filePath)}: ${message}`, { filePath });
}

/** The error of a file whose module threw when it was loaded, before any rule could read it. */
export function cloudFileLoadError(filePath: string, error: unknown): WaldeConfigurationError {
  return cloudFileError(filePath, `${FILE_NOT_LOADED}: ${error instanceof Error ? error.message : String(error)}`);
}

/**
 * The name a file gives its class: the file's name without its extension, 1 to 60 lowercase letters, digits, or inner dashes.
 * The refusal ends with the rule of the directory, where it has one, and otherwise asks for another name.
 */
export function nameOfClassFile(filePath: string, directoryRule?: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  const name = fileName.endsWith(SOURCE_FILE_EXTENSION) ? fileName.slice(0, -SOURCE_FILE_EXTENSION.length) : '';
  if (!RESOURCE_NAME_PATTERN.test(name)) {
    throw cloudFileError(filePath, `The file name must have 1 to 60 lowercase letters, digits, or inner dashes. ${directoryRule ?? 'Rename the file.'}`);
  }
  return name;
}

/**
 * The one class of a kind a file exports: by name, never as the default
 * export, and named the PascalCase form of the file.
 */
export function readClassOfFile<TClass extends { readonly name: string }>(input: ReadClassOfFileInput<TClass>): TClass {
  const { moduleNamespace, filePath, baseClassName, isClass, directoryRule } = input;
  const name = nameOfClassFile(filePath, directoryRule);
  const defaultExport = (moduleNamespace as { default?: unknown }).default;
  if (isClass(defaultExport)) {
    throw cloudFileError(filePath, `The class "${defaultExport.name}" is the default export; export it by name.`);
  }
  const classes = [...new Set(Object.values(moduleNamespace).filter(isClass))];
  if (classes.length === 0) {
    throw cloudFileError(filePath, `The file exports no class that extends ${baseClassName}.${directoryRule === undefined ? '' : ` ${directoryRule}`}`);
  }
  if (classes.length > 1) {
    const names = classes.map((candidate) => `"${candidate.name}"`).join(', ');
    throw cloudFileError(filePath, `The file exports ${classes.length} classes that extend ${baseClassName} (${names}); export exactly one.`);
  }
  const [found] = classes;
  const expected = kebabToPascal(name);
  if (found.name !== expected) {
    throw cloudFileError(filePath, `For "${name}.ts" the class must be named "${expected}"; found "${found.name}".`);
  }
  return found;
}
