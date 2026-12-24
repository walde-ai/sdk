import * as path from 'path';

import { type Result, err, ok } from '@/std';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import { refusedToolNameReason, toolNameOf } from '@/sdk/domain/entities/tool-name';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

import { ensureZodDependency } from './ensure-zod-dependency';

/** Where the tools of a project live, relative to its root. */
export const TOOLS_RELATIVE_PATH = 'dev/cloud/src/tools';

const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldToolParams {
  /** The tool's PascalCase class name, `GetOrder`. */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/** What the scaffold wrote: the file, relative to the project root, its class, and the name the model sees. */
export interface ScaffoldedTool {
  readonly fileName: string;
  readonly className: string;
  readonly toolName: string;
}

function buildToolFileContent(className: string): string {
  return [
    "import { WaldeTool } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    '',
    '// The model reads these fields and their descriptions: `z.string().describe(\'...\')`.',
    `const ${className}InputSchema = z.object({});`,
    `const ${className}OutputSchema = z.object({});`,
    `type ${className}Input = z.infer<typeof ${className}InputSchema>;`,
    `type ${className}Output = z.infer<typeof ${className}OutputSchema>;`,
    '',
    `export class ${className} extends WaldeTool<${className}Input, ${className}Output> {`,
    '  // TODO: say what the tool does and when to use it. The model reads it to decide when to call the tool.',
    `  readonly description = '${className}';`,
    `  readonly inputSchema = ${className}InputSchema;`,
    `  readonly outputSchema = ${className}OutputSchema;`,
    '',
    `  async handler(_input: ${className}Input): Promise<${className}Output> {`,
    "    throw new Error('Not implemented');",
    '  }',
    '}',
    '',
  ].join('\n');
}

/**
 * `ScaffoldTool` writes `dev/cloud/src/tools/<kebab>.ts` with a tool the push
 * accepts, and adds `zod` to the cloud package when it is missing. It refuses
 * a name the push would refuse, and an existing file.
 */
export class ScaffoldTool {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldToolParams): Promise<Result<ScaffoldedTool, string>> {
    const { name, targetPath } = params;
    const kebab = typeof name === 'string' && PASCAL_NAME_PATTERN.test(name) ? pascalToKebab(name) : '';
    if (!RESOURCE_NAME_PATTERN.test(kebab) || kebabToPascal(kebab) !== name) {
      return err(`walde tool create requires --name to be the tool's PascalCase class name, at most 60 characters as a file name (GetOrder); received "${name}".`);
    }
    const fileName = `${TOOLS_RELATIVE_PATH}/${kebab}.ts`;
    const toolName = toolNameOf(kebab);
    const refusal = refusedToolNameReason(toolName);
    if (refusal !== null) {
      return err(`${fileName}: ${refusal}`);
    }
    const filePath = path.join(targetPath, fileName);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`${fileName} already exists.`);
      }
      const zod = await ensureZodDependency(this.scaffoldingRepo, targetPath);
      if (zod.isErr()) {
        return err(zod.unwrapErr());
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildToolFileContent(name));
      return ok({ fileName, className: name, toolName });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the tool');
    }
  }
}
