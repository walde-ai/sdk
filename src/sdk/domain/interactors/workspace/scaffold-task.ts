import * as path from 'path';

import { Result, err, ok } from '@/std';

import type { TaskKind } from '@/sdk/domain/entities/task-context';
import { reservedHttpApiRouteReason } from '@/sdk/domain/entities/task-trigger';
import { kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/store-definition-reader';
import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

import { EnsureApiRegistry, REGISTRY_RELATIVE_PATH } from './ensure-api-registry';
import { CONTRACTS_RELATIVE_PATH, relativeDirectoryOf } from './task-directories';
import type { ScaffoldTaskDirectory } from './task-directories';

const CLOUD_PACKAGE_RELATIVE_PATH = 'dev/cloud/package.json';
export const ZOD_VERSION_RANGE = '^4';

/** The task kinds a task file can be scaffolded as today. */
export const SCAFFOLDABLE_TASK_KINDS: readonly TaskKind[] = Object.freeze(['api'] as const);

/**
 * A task name is the name of its file: one to sixty lowercase letters,
 * digits or dashes, never starting or ending with a dash.
 */
const TASK_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,58}[a-z0-9])?$/;

const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldTaskParams {
  /** The task's PascalCase class name, which is the PascalCase form of its file's name (`ContactForm`). */
  name: string;
  /** The kind of task to scaffold; `api` is the only kind supported today. */
  kind: TaskKind;
  /** Absolute path to the project root (the folder containing walde.json) */
  targetPath: string;
  /** The directory the task file is written to; the canonical tasks directory when omitted. */
  directory?: ScaffoldTaskDirectory;
}

/** What the scaffold wrote, for the caller to report: the three name forms and the directory chosen. */
export interface ScaffoldTaskResult {
  /** The kebab-case file stem, which is the task's name. */
  kebab: string;
  /** The class name: the PascalCase form of the stem. */
  className: string;
  /** The registry key: the camelCase form of the stem. */
  camel: string;
  /** The directory the task file was written to. */
  directory: ScaffoldTaskDirectory;
}

interface ScaffoldTaskNames {
  kebab: string;
  className: string;
  camel: string;
}

/**
 * Derive the file name, the class name and the registry key from the given
 * PascalCase name, and refuse a name that is not one. The push reads a
 * task's name off its file and requires its class to be that name in
 * PascalCase, so a name whose round trip changes it would never push.
 */
function deriveNames(name: string): Result<ScaffoldTaskNames, string> {
  const refuse = (reason: string): Result<ScaffoldTaskNames, string> => err(
    `walde task create requires --name to be the task's PascalCase name (ContactForm); received "${name}": ${reason}`,
  );

  if (!PASCAL_NAME_PATTERN.test(name)) {
    return refuse('a PascalCase name starts with a letter and continues with letters and digits only.');
  }
  const kebab = pascalToKebab(name);
  const className = kebabToPascal(kebab);
  if (className !== name || !TASK_NAME_PATTERN.test(kebab)) {
    return refuse('the name cannot be turned into a task file name and back unchanged.');
  }
  return ok({ kebab, className, camel: `${name.charAt(0).toLowerCase()}${name.slice(1)}` });
}

function buildContractsContent(className: string, kebab: string): string {
  return [
    `// ${kebab}.ts — contracts for ${className}`,
    `import { z } from 'zod';`,
    '',
    `// TODO: define the input fields for ${className} (the platform validates`,
    `// every request against this schema before the handler runs)`,
    `export const ${className}InputSchema = z.strictObject({});`,
    '',
    `export type ${className}Input = z.infer<typeof ${className}InputSchema>;`,
    '',
    `// TODO: define the output fields for ${className}`,
    `export const ${className}OutputSchema = z.strictObject({});`,
    '',
    `export type ${className}Output = z.infer<typeof ${className}OutputSchema>;`,
    '',
  ].join('\n');
}

/** The task file: an API task, a `WaldeApi` subclass that declares its input schema. */
function buildApiTaskContent(className: string, kebab: string): string {
  return [
    "import { WaldeApi } from '@walde.ai/sdk';",
    `import { ${className}InputSchema } from '../contracts/${kebab}';`,
    `import type { ${className}Input, ${className}Output } from '../contracts/${kebab}';`,
    '',
    '// Requires a signed-in user of the default pool once the project declares a user pool; declare `readonly auth = WaldeAuth.public();` to open it.',
    `export class ${className} extends WaldeApi<${className}Input, ${className}Output> {`,
    `  readonly inputSchema = ${className}InputSchema;`,
    '',
    `  async handler(_input: ${className}Input): Promise<${className}Output> {`,
    `    throw new Error('Not implemented');`,
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * Ensures the `zod` dependency is present in the project's
 * `dev/cloud/package.json`, adding it when absent without touching any other
 * entry. Necessary so a scaffold against a pre-existing project still
 * produces a cloud package whose schema-first contracts install and
 * type-check. A missing file is left alone: this never creates the cloud
 * package itself (the project template owns that file).
 */
async function ensureZodDependency(
  scaffoldingRepo: IScaffoldingRepo,
  targetPath: string,
): Promise<Result<void, string>> {
  try {
    const packagePath = path.join(targetPath, CLOUD_PACKAGE_RELATIVE_PATH);

    if (!(await scaffoldingRepo.fileExists(packagePath))) {
      return ok(undefined);
    }

    const raw = await scaffoldingRepo.readFile(packagePath);
    let parsed: { dependencies?: Record<string, string> };
    try {
      parsed = JSON.parse(raw) as { dependencies?: Record<string, string> };
    } catch {
      return err(`Failed to parse ${CLOUD_PACKAGE_RELATIVE_PATH} as JSON; cannot ensure the zod dependency.`);
    }

    const dependencies = parsed.dependencies ?? {};
    if (dependencies['zod'] !== undefined) {
      return ok(undefined);
    }

    parsed.dependencies = { ...dependencies, zod: ZOD_VERSION_RANGE };
    await scaffoldingRepo.writeFile(packagePath, JSON.stringify(parsed, null, 2));
    return ok(undefined);
  } catch (error) {
    return err(error instanceof Error ? error.message : 'Failed to ensure the zod dependency');
  }
}

/**
 * Parses the existing registry file content and extracts all registered camelCase keys
 * from inside the `WaldeApiRegistry` interface block (ignoring any auto-managed
 * user pools augmentation appended below it).
 */
function parseRegisteredKeys(content: string): Set<string> {
  const keys = new Set<string>();
  const interfaceMatch = content.match(/interface WaldeApiRegistry \{([\s\S]*?)\}/);
  const body = interfaceMatch ? interfaceMatch[1] : content;
  const lineRegex = /^\s+(\w+):\s*\{/gm;
  let match;
  while ((match = lineRegex.exec(body)) !== null) {
    keys.add(match[1]);
  }
  return keys;
}

function waldeTimestamp(): string {
  return new Date().toISOString();
}

/**
 * Rewrites the typeRoots registry file to include a new entry for the given task.
 *
 * The file lives at `dev/ui/types/walde-cloud-api/index.d.ts`. It is a TypeScript
 * module (imports `@walde.ai/sdk`) so that `declare module '@walde.ai/sdk'` is
 * treated as an augmentation. The `typeRoots` + `types` settings in the UI tsconfig
 * cause TypeScript to auto-include this file globally — no manual import needed.
 *
 * The rewrite is line based: the import joins the import block before the
 * `declare module` line, and the entry joins the `WaldeApiRegistry` interface
 * before its closing brace, one entry per line. A file the earlier writer left
 * with its first entry on the interface's own line is normalized on the way.
 * A file that holds no interface block is left as it is rather than corrupted.
 */
function addEntryToRegistry(existing: string, names: ScaffoldTaskNames): string {
  const { className, kebab, camel } = names;
  // Import path is relative from dev/ui/types/walde-cloud-api/ to dev/cloud/src/contracts/
  const importLine = `import type { ${className}Input, ${className}Output } from '../../cloud/src/contracts/${kebab}';`;
  const entryLine = `    ${camel}: { input: ${className}Input; output: ${className}Output };`;
  const header = `// Auto-managed by Walde. Do not edit this file manually. Last updated: ${waldeTimestamp()}`;

  const rewritten: string[] = [];
  let importWritten = false;
  let entryWritten = false;

  const writeEntryBeforeInterfaceClose = (): boolean => {
    const insideInterface = rewritten.some((line) => line.includes('interface WaldeApiRegistry {'));
    if (insideInterface && !entryWritten) {
      rewritten.push(entryLine);
      entryWritten = true;
    }
    return insideInterface;
  };

  for (const line of existing.split('\n')) {
    if (/^\/\/ Auto-managed by Walde\./.test(line)) {
      rewritten.push(header);
      continue;
    }

    if (!importWritten && line.startsWith("declare module '@walde.ai/sdk'")) {
      // Strip blank lines between the existing imports and the declaration,
      // append the new import onto the import block, then restore the single
      // blank line separating imports from the declaration.
      while (rewritten.length > 0 && rewritten[rewritten.length - 1].trim() === '') {
        rewritten.pop();
      }
      if (!existing.includes(importLine)) {
        rewritten.push(importLine);
      }
      rewritten.push('', line);
      importWritten = true;
      continue;
    }

    const interfaceLine = line.match(/^(\s*interface WaldeApiRegistry \{)(.*)$/);
    if (interfaceLine !== null) {
      rewritten.push(`${interfaceLine[1]}`);
      const rest = interfaceLine[2].trim();
      if (rest === '}') {
        // An empty interface written on one line.
        rewritten.push(entryLine, '  }');
        entryWritten = true;
      } else if (rest.length > 0) {
        // A first entry the earlier writer left on the interface's own line.
        rewritten.push(`    ${rest}`);
      }
      continue;
    }

    // A closing brace on its own line: inside the interface, the new entry
    // precedes it; anywhere else it is just the line.
    if (/^\s*\}\s*$/.test(line)) {
      writeEntryBeforeInterfaceClose();
    }
    rewritten.push(line);
  }

  return entryWritten ? rewritten.join('\n') : existing;
}

/**
 * Appends a barrel export to the task directory's `index.ts` and refreshes the timestamp.
 */
function addBarrelExport(existing: string, names: ScaffoldTaskNames): string {
  const updated = existing.replace(
    /^\/\/ Auto-managed by Walde\..*$/m,
    `// Auto-managed by Walde. Do not edit this file manually. Last updated: ${waldeTimestamp()}`
  );
  const exportLine = `export { ${names.className} } from './${names.kebab}';`;
  return updated.trimEnd() + '\n' + exportLine + '\n';
}

/**
 * Scaffolds a new task in the user's Walde project.
 *
 * Creates:
 * 1. `dev/cloud/src/contracts/<kebab>.ts` — schema-first input/output zod
 *    schemas with the types inferred from them (`TODO` placeholders)
 * 2. `dev/cloud/src/<directory>/<kebab>.ts` — the task file: for an API task,
 *    a `WaldeApi` subclass stub declaring its input schema
 * 3. `dev/cloud/src/<directory>/index.ts` — the barrel export (Walde-managed)
 * 4. `dev/ui/types/walde-cloud-api/index.d.ts` — the typeRoots augmentation of an API task (Walde-managed)
 *
 * The directory is the canonical tasks directory unless the caller names the
 * legacy one. Also ensures the `zod` dependency exists in `dev/cloud/package.json`.
 */
export class ScaffoldTask {
  private readonly ensureApiRegistry: EnsureApiRegistry;

  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {
    this.ensureApiRegistry = new EnsureApiRegistry(scaffoldingRepo);
  }

  async execute(params: ScaffoldTaskParams): Promise<Result<ScaffoldTaskResult, string>> {
    try {
      if (!SCAFFOLDABLE_TASK_KINDS.includes(params.kind)) {
        return err(
          `walde task create requires --kind to be one of: ${SCAFFOLDABLE_TASK_KINDS.join(', ')}; received "${String(params.kind)}".`,
        );
      }
      const derived = deriveNames(params.name);
      if (derived.isErr()) {
        return err(derived.unwrapErr());
      }
      const names = derived.unwrap();
      // Every scaffoldable kind is an API task, reached at a route named after its file.
      const reservedReason = reservedHttpApiRouteReason(names.kebab);
      if (reservedReason !== null) {
        return err(`walde task create cannot create the API task "${params.name}": ${reservedReason}`);
      }
      const directory = params.directory ?? 'tasks';
      if (directory !== 'tasks' && directory !== 'apis') {
        return err(`Unknown task directory "${String(directory)}"; a task file lives under tasks or apis.`);
      }

      const registryResult = await this.ensureApiRegistry.execute({ targetPath: params.targetPath, directory });
      if (registryResult.isErr()) {
        return err(registryResult.unwrapErr());
      }

      const zodResult = await ensureZodDependency(this.scaffoldingRepo, params.targetPath);
      if (zodResult.isErr()) {
        return err(zodResult.unwrapErr());
      }

      const registryPath = path.join(params.targetPath, REGISTRY_RELATIVE_PATH);
      const registryContent = await this.scaffoldingRepo.readFile(registryPath);
      const existingKeys = parseRegisteredKeys(registryContent);

      if (existingKeys.has(names.camel)) {
        return err(
          `An API named '${names.camel}' already exists in WaldeApiRegistry. ` +
            `Choose a different --name or edit the existing handler.`
        );
      }

      const existingFile = await this.findExistingTaskFile(params.targetPath, names.kebab);
      if (existingFile !== null) {
        return err(
          `A task file already exists at ${existingFile}; choose another --name or edit the existing task.`,
        );
      }

      const contractsPath = path.join(params.targetPath, CONTRACTS_RELATIVE_PATH, `${names.kebab}.ts`);
      await this.scaffoldingRepo.createDirectory(path.dirname(contractsPath));
      await this.scaffoldingRepo.writeFile(contractsPath, buildContractsContent(names.className, names.kebab));

      const taskDirectory = relativeDirectoryOf(directory);
      const taskPath = path.join(params.targetPath, taskDirectory, `${names.kebab}.ts`);
      await this.scaffoldingRepo.createDirectory(path.dirname(taskPath));
      await this.scaffoldingRepo.writeFile(taskPath, buildApiTaskContent(names.className, names.kebab));

      await this.scaffoldingRepo.writeFile(registryPath, addEntryToRegistry(registryContent, names));

      const barrelPath = path.join(params.targetPath, taskDirectory, 'index.ts');
      const barrelContent = await this.scaffoldingRepo.readFile(barrelPath);
      await this.scaffoldingRepo.writeFile(barrelPath, addBarrelExport(barrelContent, names));

      return ok({ ...names, directory });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the task');
    }
  }

  /**
   * The file a task of this name already occupies, in either directory. A
   * name is the name of one file: two files naming one task could not both
   * be deployed.
   */
  private async findExistingTaskFile(targetPath: string, kebab: string): Promise<string | null> {
    for (const directory of ['tasks', 'apis'] as const) {
      const relativePath = `${relativeDirectoryOf(directory)}/${kebab}.ts`;
      if (await this.scaffoldingRepo.fileExists(path.join(targetPath, relativePath))) {
        return relativePath;
      }
    }
    return null;
  }
}
