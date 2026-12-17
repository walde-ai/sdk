import * as path from 'path';

import { Result, err, ok } from '@/std';
import { kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import {
  CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH,
  parseDefaultPoolFromCloudRegistry,
  writeUserPoolRegistries,
  type UserPoolRegistryEntry,
} from './render-user-pool-registries';

const USER_POOLS_RELATIVE_PATH = 'dev/cloud/src/user-pools';
const PRESETS_RELATIVE_PATH = 'dev/cloud/src/presets';
const USER_POOL_CLASS_SUFFIX = 'UserPool';
const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldUserPoolParams {
  /** The pool's PascalCase name, with or without the `UserPool` suffix (`Users` or `UsersUserPool`). */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
  /** Whether to write `static readonly default = true` into the new file. */
  readonly default: boolean;
}

export interface ScaffoldedUserPool {
  readonly fileName: string;
  readonly className: string;
  readonly otherPoolFiles: readonly string[];
  /**
   * The other pool files that already declare `static readonly default = true`
   * (outside comments), read as text without evaluating the module.
   */
  readonly defaultPoolFiles: readonly string[];
  /**
   * Whether the scaffold rewrote both registries. It does not when the project
   * has presets: their pools are known only by evaluating the preset modules,
   * which the scaffold never does, so the caller refreshes the registries with
   * `MakeWaldeWorkspace().userPools({ path }).sync()` instead.
   */
  readonly registriesWritten: boolean;
}

interface ScaffoldUserPoolNames {
  readonly kebab: string;
  readonly className: string;
}

function deriveNames(name: string): Result<ScaffoldUserPoolNames, string> {
  const refuse = (reason: string): Result<ScaffoldUserPoolNames, string> =>
    err(
      `walde user-pool create requires --name to be the pool's PascalCase name, with or without the ${USER_POOL_CLASS_SUFFIX} suffix (Users or UsersUserPool); received "${name}": ${reason}`,
    );

  if (!PASCAL_NAME_PATTERN.test(name)) {
    return refuse('a PascalCase name starts with an uppercase letter and continues with letters and digits only.');
  }
  const stem = name.endsWith(USER_POOL_CLASS_SUFFIX)
    ? name.slice(0, -USER_POOL_CLASS_SUFFIX.length)
    : name;
  if (stem.length === 0) {
    return refuse(`the name must carry more than the ${USER_POOL_CLASS_SUFFIX} suffix.`);
  }
  const kebab = pascalToKebab(stem);
  const className = `${kebabToPascal(kebab)}${USER_POOL_CLASS_SUFFIX}`;
  if (kebab.length > 60 || className !== `${stem}${USER_POOL_CLASS_SUFFIX}`) {
    return refuse('the name cannot be turned into a user pool file name and back unchanged.');
  }
  return ok({ kebab, className });
}

function buildUserPoolFileContent(className: string, isDefault: boolean): string {
  const header = [
    "import { WaldeUserPool } from '@walde.ai/sdk';",
    '',
    '// A user pool signs users in by email and password, disables self sign-up,',
    '// keeps termination protection enabled, and uses an 8-character password policy.',
    '// Override any of the seven settings you need:',
    '//   static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;',
    '//   static readonly groups = { admin: WaldeUserGroup.group() };',
    '//   static readonly attributes = { companyName: WaldeUserAttribute.string().optional() };',
    '//   static readonly passwordPolicy = { minimumLength: 10, requireUppercase: true, requireLowercase: true, requireNumbers: true, requireSymbols: false };',
    '//   static readonly mfa = WaldeUserPool.MFA_OPTIONAL;',
    '//   static readonly default = true;',
    '//   static readonly terminationProtection = WaldeUserPool.TERMINATION_PROTECTION_DISABLED;',
  ];

  if (isDefault) {
    return [
      ...header,
      `export class ${className} extends WaldeUserPool {`,
      '  static readonly default = true;',
      '}',
      '',
    ].join('\n');
  }

  return [
    ...header,
    `export class ${className} extends WaldeUserPool {}`,
    '',
  ].join('\n');
}

const DEFAULT_DECLARATION_PATTERN = /^\s*static\s+(?:override\s+)?readonly\s+default\s*(?::\s*boolean\s*)?=\s*true\b/m;

/**
 * Whether a pool file's source declares `static readonly default = true` on a
 * line of its own. The scaffold's header mentions the declaration in a `//`
 * comment, which this does not count.
 */
function declaresDefault(source: string): boolean {
  return DEFAULT_DECLARATION_PATTERN.test(source);
}

function toDirectPoolEntries(
  userPoolsDir: string,
  listedPaths: readonly string[],
): Array<{ readonly name: string; readonly className: string; readonly relativeFile: string }> {
  const normalizedDir = path.resolve(userPoolsDir);
  const entries: Array<{ name: string; className: string; relativeFile: string }> = [];
  for (const fullPath of listedPaths) {
    const resolved = path.resolve(fullPath);
    if (path.dirname(resolved) !== normalizedDir) {
      continue;
    }
    const base = path.basename(resolved);
    if (!base.endsWith('.ts') || base === 'index.ts') {
      continue;
    }
    const name = base.slice(0, -'.ts'.length);
    entries.push({
      name,
      className: `${kebabToPascal(name)}${USER_POOL_CLASS_SUFFIX}`,
      relativeFile: `${USER_POOLS_RELATIVE_PATH}/${base}`,
    });
  }
  return entries.sort((left, right) => left.name.localeCompare(right.name));
}

/**
 * Scaffolds a user pool file under `dev/cloud/src/user-pools/<name>.ts`,
 * refuses an existing file, never edits any other pool file, and writes both
 * registries from file names without evaluating user modules.
 */
export class ScaffoldUserPool {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldUserPoolParams): Promise<Result<ScaffoldedUserPool, string>> {
    const names = deriveNames(params.name);
    if (names.isErr()) {
      return err(names.unwrapErr());
    }

    const { kebab, className } = names.unwrap();
    const userPoolsDir = path.join(params.targetPath, USER_POOLS_RELATIVE_PATH);
    const relativeFileName = `${USER_POOLS_RELATIVE_PATH}/${kebab}.ts`;
    const filePath = path.join(userPoolsDir, `${kebab}.ts`);

    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(
          `A user pool file already exists at ${relativeFileName}; choose another --name or edit the existing user pool.`,
        );
      }

      const existingListed = await this.scaffoldingRepo.listFiles(userPoolsDir);
      const otherEntries = toDirectPoolEntries(userPoolsDir, existingListed);
      const otherPoolFiles = otherEntries.map((entry) => entry.relativeFile);
      const defaultPoolFiles: string[] = [];
      for (const entry of otherEntries) {
        const source = await this.scaffoldingRepo.readFile(path.join(params.targetPath, entry.relativeFile));
        if (declaresDefault(source)) {
          defaultPoolFiles.push(entry.relativeFile);
        }
      }

      await this.scaffoldingRepo.createDirectory(userPoolsDir);
      await this.scaffoldingRepo.writeFile(
        filePath,
        buildUserPoolFileContent(className, params.default),
      );

      const allEntries: UserPoolRegistryEntry[] = [
        ...otherEntries.map((entry) => ({ name: entry.name, className: entry.className })),
        { name: kebab, className },
      ].sort((left, right) => left.name.localeCompare(right.name));

      const presetsDir = path.join(params.targetPath, PRESETS_RELATIVE_PATH);
      const presetFiles = (await this.scaffoldingRepo.listFiles(presetsDir)).filter(
        (file) => path.dirname(path.resolve(file)) === path.resolve(presetsDir) && file.endsWith('.ts'),
      );
      if (presetFiles.length > 0) {
        return ok({
          fileName: relativeFileName,
          className,
          otherPoolFiles,
          defaultPoolFiles,
          registriesWritten: false,
        });
      }

      let defaultPool: string | null;
      if (otherEntries.length === 0 || params.default) {
        defaultPool = kebab;
      } else {
        const cloudRegistryPath = path.join(params.targetPath, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH);
        if (await this.scaffoldingRepo.fileExists(cloudRegistryPath)) {
          const existingRegistry = await this.scaffoldingRepo.readFile(cloudRegistryPath);
          const parsed = parseDefaultPoolFromCloudRegistry(existingRegistry);
          defaultPool = parsed !== null && allEntries.some((entry) => entry.name === parsed)
            ? parsed
            : null;
        } else {
          defaultPool = null;
        }
      }

      await writeUserPoolRegistries({
        scaffoldingRepo: this.scaffoldingRepo,
        targetPath: params.targetPath,
        pools: allEntries,
        defaultPool,
      });

      return ok({
        fileName: relativeFileName,
        className,
        otherPoolFiles,
        defaultPoolFiles,
        registriesWritten: true,
      });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the user pool');
    }
  }
}
