import * as path from 'path';

import { Result, err, ok } from '@/std';
import { pascalToKebab } from '@/sdk/domain/entities/store-definition-reader';
import { kebabToPascal } from '@/sdk/domain/entities/store-definition-reader';
import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

const STORES_RELATIVE_PATH = 'dev/cloud/src/stores';
const STORE_CLASS_SUFFIX = 'Store';
const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldStoreParams {
  /** The store's PascalCase name, with or without the `Store` suffix (`Leads` or `LeadsStore`). */
  name: string;
  /** Absolute path to the project root (the folder containing walde.json) */
  targetPath: string;
}

interface ScaffoldStoreNames {
  /** The kebab-case file stem, which is the store's name: `leads`. */
  kebab: string;
  /** The class name: the PascalCase form of the stem followed by `Store`. */
  className: string;
}

/**
 * Derive the file name and the class name from the given name: a trailing
 * `Store` is removed, what remains becomes the kebab-case file name through
 * the same derivation `ScaffoldApi` uses, and the class carries the suffix
 * again — so `Leads` and `LeadsStore` name the same file.
 */
function deriveNames(name: string): Result<ScaffoldStoreNames, string> {
  const refuse = (reason: string): Result<ScaffoldStoreNames, string> => err(
    `walde store create requires --name to be the store's PascalCase name, with or without the ${STORE_CLASS_SUFFIX} suffix (Leads or LeadsStore); received "${name}": ${reason}`,
  );

  if (!PASCAL_NAME_PATTERN.test(name)) {
    return refuse('a PascalCase name starts with a letter and continues with letters and digits only.');
  }
  const stem = name.endsWith(STORE_CLASS_SUFFIX) ? name.slice(0, -STORE_CLASS_SUFFIX.length) : name;
  if (stem.length === 0) {
    return refuse(`the name must carry more than the ${STORE_CLASS_SUFFIX} suffix.`);
  }
  const kebab = pascalToKebab(stem);
  const className = `${kebabToPascal(kebab)}${STORE_CLASS_SUFFIX}`;
  // The push reads the file's name as the store's name and requires the
  // class to be that name in PascalCase with the suffix, so a name whose
  // round trip changes it would never push.
  if (kebab.length > 60 || className !== `${stem}${STORE_CLASS_SUFFIX}`) {
    return refuse('the name cannot be turned into a store file name and back unchanged.');
  }
  return ok({ kebab, className });
}

/**
 * The default store file: the import of `WaldeStore`, the class extending
 * it, and a comment listing the three settings a developer may override and
 * how handlers grant themselves access.
 */
function buildStoreFileContent(className: string): string {
  return [
    "import { WaldeStore } from '@walde.ai/sdk';",
    '',
    '// A store keeps termination protection, keys its documents by `id` and accepts',
    '// any document. Override the settings you need:',
    "//   static readonly partitionKey = 'email';",
    '//   static readonly terminationProtection = WaldeStore.TERMINATION_PROTECTION_DISABLED;',
    '//   static readonly schema = WaldeStore.versions(Lead20261205);',
    `// Handlers reach this store through this.cloud().store(${className}) after granting it in readonly permissions, e.g. ${className}.grant().read().write().`,
    `export class ${className} extends WaldeStore {}`,
    '',
  ].join('\n');
}

/**
 * Scaffolds a store file with the default store, the sibling of
 * `ScaffoldApi`. It refuses when the target file exists, creates the stores
 * directory when it is missing, and writes the one file. It touches no
 * registry and no dependency manifest: a store needs neither.
 */
export class ScaffoldStore {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldStoreParams): Promise<Result<void, string>> {
    const names = deriveNames(params.name);
    if (names.isErr()) {
      return err(names.unwrapErr());
    }

    const filePath = path.join(params.targetPath, STORES_RELATIVE_PATH, `${names.unwrap().kebab}.ts`);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(
          `A store file already exists at ${STORES_RELATIVE_PATH}/${names.unwrap().kebab}.ts; choose another --name or edit the existing store.`,
        );
      }

      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildStoreFileContent(names.unwrap().className));
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the store');
    }
  }
}
