import * as path from 'path';

import { type Result, err, ok } from '@/std';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

/** Where the agents of a project and their profiles live, relative to its root. */
export const AGENTS_RELATIVE_PATH = 'dev/cloud/src/agents';

const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldAgentParams {
  /** The agent's PascalCase class name, `Support`. */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/** What the scaffold wrote: the file, relative to the project root, and its class. */
export interface ScaffoldedAgent {
  readonly fileName: string;
  readonly className: string;
}

/** The name of the file of a class of the agents directory; null for a name that no file can have. */
export function agentFileNameOf(className: string): string | null {
  const kebab = typeof className === 'string' && PASCAL_NAME_PATTERN.test(className) ? pascalToKebab(className) : '';
  return RESOURCE_NAME_PATTERN.test(kebab) && kebabToPascal(kebab) === className ? kebab : null;
}

function buildAgentFileContent(className: string): string {
  return [
    "import { WaldeAgent } from '@walde.ai/sdk';",
    '',
    '// `readonly tools = [...]` lists the tools the agent can call, and',
    '// `readonly skills = [...]` the skills it can load.',
    `export class ${className} extends WaldeAgent {`,
    '  // TODO: say who the agent is and how it works. The model reads it before every conversation.',
    `  readonly instructions = 'You are ${className}.';`,
    '}',
    '',
  ].join('\n');
}

/** `ScaffoldAgent` writes `dev/cloud/src/agents/<kebab>.ts` with an agent the push accepts. It refuses an existing file. */
export class ScaffoldAgent {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute({ name, targetPath }: ScaffoldAgentParams): Promise<Result<ScaffoldedAgent, string>> {
    const kebab = agentFileNameOf(name);
    if (kebab === null) {
      return err(`walde agent create requires --name to be the agent's PascalCase class name, at most 60 characters as a file name (Support); received "${name}".`);
    }
    const fileName = `${AGENTS_RELATIVE_PATH}/${kebab}.ts`;
    const filePath = path.join(targetPath, fileName);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`${fileName} already exists.`);
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildAgentFileContent(name));
      return ok({ fileName, className: name });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the agent');
    }
  }
}
