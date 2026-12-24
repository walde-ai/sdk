import * as path from 'path';

import { Result, err, ok } from '@/std';
import { PUBLIC_SAFE_CONTENT_TYPES } from '@/sdk/domain/entities/public-safe-content-types';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { directSourceFiles } from './direct-source-files';
import { writeFilesRegistries } from './render-files-registries';
import { FILES_RELATIVE_PATH } from './sync-files-registries';

const FILES_CLASS_SUFFIX = 'Files';
const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldFilesParams {
  /** The store's PascalCase name, with or without the `Files` suffix (`Avatars` or `AvatarsFiles`). */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
  /** `public` writes a public store; private when omitted. */
  readonly access?: 'private' | 'public';
  /** The content types the store accepts; required for a public store, each a member of the closed list. */
  readonly accept?: readonly string[];
}

/** What the scaffold wrote: the file, relative to the project root, and the class it exports. */
export interface ScaffoldedFiles {
  readonly fileName: string;
  readonly className: string;
}

function deriveNames(name: string): Result<{ kebab: string; className: string }, string> {
  const refuse = (reason: string): Result<{ kebab: string; className: string }, string> => err(
    `walde files create requires --name to be the store's PascalCase name, with or without the ${FILES_CLASS_SUFFIX} suffix (Avatars or AvatarsFiles); received "${name}": ${reason}`,
  );
  if (typeof name !== 'string' || !PASCAL_NAME_PATTERN.test(name)) {
    return refuse('a PascalCase name starts with a letter and continues with letters and digits only.');
  }
  const stem = name.endsWith(FILES_CLASS_SUFFIX) && name.length > FILES_CLASS_SUFFIX.length
    ? name.slice(0, -FILES_CLASS_SUFFIX.length)
    : name;
  const kebab = pascalToKebab(stem);
  const className = kebabToPascal(kebab);
  // The push names the store by its file and requires the class to be that
  // name in PascalCase, so a name whose round trip changes it never pushes.
  if (!RESOURCE_NAME_PATTERN.test(kebab) || className !== stem) {
    return refuse('the name cannot be turned into a file store file name and back unchanged.');
  }
  return ok({ kebab, className });
}

function validateAccept(access: 'private' | 'public', accept: readonly string[]): string | null {
  if (access !== 'public') {
    return null;
  }
  if (accept.length === 0) {
    return 'A public file store declares the content types it accepts; pass --accept <contentType> at least once.';
  }
  const unsafe = accept.find((entry) => !PUBLIC_SAFE_CONTENT_TYPES.includes(entry));
  if (unsafe !== undefined) {
    return `A public file store accepts only safe content types; "${unsafe}" is not one of them.`;
  }
  return null;
}

function buildFilesFileContent(className: string, access: 'private' | 'public', accept: readonly string[]): string {
  const settings: string[] = [];
  if (access === 'public') {
    settings.push('  static readonly access = WaldeFiles.PUBLIC;');
  }
  if (accept.length > 0) {
    settings.push(`  static readonly accept = [${accept.map((entry) => `'${entry}'`).join(', ')}];`);
  }
  const lines = ["import { WaldeFiles } from '@walde.ai/sdk';", ''];
  if (settings.length === 0) {
    lines.push(`export class ${className} extends WaldeFiles {}`);
  } else {
    lines.push(`export class ${className} extends WaldeFiles {`, ...settings, '}');
  }
  lines.push('');
  return lines.join('\n');
}

/**
 * `ScaffoldFiles` writes `dev/cloud/src/files/<kebab>.ts`, the public form
 * (`access` and `accept`) or the private form (an empty class, or `accept`
 * alone when given), then refreshes the two registries the frontend's
 * `walde.files('<name>')` is typed from, naming every store file of the
 * directory. It refuses a name outside the resource name pattern, an
 * existing file, a public store without accepted types, and a type outside
 * the closed list, so it never writes a file the push would refuse.
 */
export class ScaffoldFiles {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldFilesParams): Promise<Result<ScaffoldedFiles, string>> {
    const names = deriveNames(params.name);
    if (names.isErr()) {
      return err(names.unwrapErr());
    }
    const { kebab, className } = names.unwrap();
    const access = params.access ?? 'private';
    const accept = [...(params.accept ?? [])];
    const refusedAccept = validateAccept(access, accept);
    if (refusedAccept !== null) {
      return err(refusedAccept);
    }
    const fileName = `${FILES_RELATIVE_PATH}/${kebab}.ts`;
    const filePath = path.join(params.targetPath, FILES_RELATIVE_PATH, `${kebab}.ts`);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`${fileName} already exists.`);
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildFilesFileContent(className, access, accept));

      const filesDirectory = path.join(params.targetPath, FILES_RELATIVE_PATH);
      const stems = directSourceFiles(filesDirectory, await this.scaffoldingRepo.listFiles(filesDirectory))
        .map((file) => path.basename(file, '.ts'))
        .filter((stem) => RESOURCE_NAME_PATTERN.test(stem));
      if (!stems.includes(kebab)) {
        stems.push(kebab);
      }
      await writeFilesRegistries({
        scaffoldingRepo: this.scaffoldingRepo,
        targetPath: params.targetPath,
        stores: stems.map((stem) => ({ name: stem, className: kebabToPascal(stem) })),
      });
      return ok({ fileName, className });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the file store');
    }
  }
}
