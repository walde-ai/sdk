import * as path from 'path';

import { type Result, err, ok } from '@/std';
import type { AgentChatDefinition } from '@/sdk/domain/entities/agent-definition';
import type { WaldeAgentChat } from '@/sdk/domain/entities/agent-profile';
import { readAgentChat } from '@/sdk/domain/entities/agent-profile-definition-reader';
import { MAX_AGENT_PROFILE_NAME_LENGTH } from '@/sdk/domain/entities/agent-task-name';
import { CONTAINER_SIZES, isContainerSize } from '@/sdk/domain/entities/container-runtime-rule';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

import { AGENTS_RELATIVE_PATH, agentFileNameOf } from './scaffold-agent';

/** The container of a profile whose size nobody chose. */
export const DEFAULT_AGENT_SIZE = 'c1.medium';

export interface ScaffoldAgentProfileParams {
  /** The profile's PascalCase class name, `SupportChat`. */
  readonly name: string;
  /** The class name of the agent it runs, whose file exists: `Support`. */
  readonly agent: string;
  /** The model, such as `anthropic/claude-opus-5-5`. The deploy checks it. */
  readonly model: string;
  /** The size of the container; `c1.medium` when absent. */
  readonly size?: string;
  /** Offers the profile as a chat. */
  readonly chat?: WaldeAgentChat;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/** What the scaffold wrote: the file, relative to the project root, its class, and its chat with the handle. */
export interface ScaffoldedAgentProfile {
  readonly fileName: string;
  readonly className: string;
  readonly chat: AgentChatDefinition | null;
}

/** A text as a TypeScript string, in the quotes the other files use. */
function literal(text: string): string {
  const escaped = JSON.stringify(text).slice(1, -1).replace(/\\"/g, '"').replace(/'/g, "\\'");
  return `'${escaped}'`;
}

function buildProfileFileContent(params: ScaffoldAgentProfileParams, agentFileName: string, size: string): string {
  const { name, agent, model, chat } = params;
  return [
    "import { WaldeAgentProfile, WaldeRuntime } from '@walde.ai/sdk';",
    `import { ${agent} } from './${agentFileName}';`,
    '',
    `export class ${name} extends WaldeAgentProfile {`,
    `  readonly agent = ${agent};`,
    `  readonly model = ${literal(model)};`,
    `  readonly runtime = WaldeRuntime.job({ size: ${literal(size)} });`,
    ...(chat === undefined ? [] : [`  readonly chat = { name: ${literal(chat.name)}, description: ${literal(chat.description)} };`]),
    '}',
    '',
  ].join('\n');
}

/**
 * `ScaffoldAgentProfile` writes `dev/cloud/src/agents/<kebab>.ts` with a
 * profile of an agent of the project. It refuses what the push would refuse,
 * an agent whose file does not exist, and an existing file.
 */
export class ScaffoldAgentProfile {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldAgentProfileParams): Promise<Result<ScaffoldedAgentProfile, string>> {
    const { name, agent, model, size = DEFAULT_AGENT_SIZE, targetPath } = params;
    const kebab = agentFileNameOf(name);
    if (kebab === null || kebab.length > MAX_AGENT_PROFILE_NAME_LENGTH) {
      return err(`walde agent profile create requires --name to be the profile's PascalCase class name, at most ${MAX_AGENT_PROFILE_NAME_LENGTH} characters as a file name (SupportChat); received "${name}".`);
    }
    const agentFileName = agentFileNameOf(agent);
    if (agentFileName === null) {
      return err(`walde agent profile create requires --agent to be the agent's PascalCase class name (Support); received "${agent}".`);
    }
    if (model.trim() === '') {
      return err('walde agent profile create requires --model to name a model, such as "anthropic/claude-opus-5-5".');
    }
    if (!isContainerSize(size)) {
      return err(`walde agent profile create has no size "${size}". The sizes are: ${Object.keys(CONTAINER_SIZES).join(', ')}.`);
    }
    const fileName = `${AGENTS_RELATIVE_PATH}/${kebab}.ts`;
    const filePath = path.join(targetPath, fileName);
    try {
      const chat = params.chat === undefined ? null : readAgentChat(params.chat, { name: kebab, filePath: fileName });
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`${fileName} already exists.`);
      }
      const agentFile = `${AGENTS_RELATIVE_PATH}/${agentFileName}.ts`;
      if (!await this.scaffoldingRepo.fileExists(path.join(targetPath, agentFile))) {
        return err(`${agentFile} does not exist. Run \`walde agent create --name ${agent}\` first.`);
      }
      await this.scaffoldingRepo.writeFile(filePath, buildProfileFileContent(params, agentFileName, size));
      return ok({ fileName, className: name, chat });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the profile');
    }
  }
}
