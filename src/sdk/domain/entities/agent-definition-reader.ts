import { type WaldeAgent, type WaldeAgentClass, isWaldeAgentClass } from './agent';
import type { AgentDefinition, AgentSkill } from './agent-definition';
import { cloudFileError, nameOfClassFile, readClassOfFile } from './cloud-class-file';
import { readConnectorList } from './connector-list-reader';
import { type WaldeSkillClass, isWaldeSkillClass } from './skill';
import type { NamedToolClass } from './skill-definition-reader';
import { nameTools, readToolList } from './tool-list-reader';

/** The most characters of an agent's instructions, which the model reads in one piece. */
export const MAX_AGENT_INSTRUCTIONS_LENGTH = 100_000;

/** A skill of the project with the name its file gives it. */
export interface NamedSkillClass {
  readonly skillClass: WaldeSkillClass;
  readonly name: string;
}

/** What an agent is read from beside its class. */
export interface AgentSources {
  readonly filePath: string;
  /** The tools of the project, which name the ones an agent and its skills list. */
  readonly projectTools: readonly NamedToolClass[];
  /** The skills of the project, which name the ones an agent lists. */
  readonly projectSkills: readonly NamedSkillClass[];
}

/** The agent a refusal names. */
interface AgentSubject {
  readonly name: string;
  readonly sources: AgentSources;
}

function readInstructions(agent: WaldeAgent, { name, sources }: AgentSubject): string {
  const instructions: unknown = agent.instructions;
  if (typeof instructions !== 'string' || instructions.trim() === '' || instructions.length > MAX_AGENT_INSTRUCTIONS_LENGTH) {
    throw cloudFileError(sources.filePath, `"instructions" of agent "${name}" must have 1 to ${MAX_AGENT_INSTRUCTIONS_LENGTH} characters.`);
  }
  return instructions;
}

function readSkills(agent: WaldeAgent, { name, sources }: AgentSubject): readonly AgentSkill[] {
  const declared: unknown = agent.skills;
  if (!Array.isArray(declared) || !declared.every(isWaldeSkillClass)) {
    throw cloudFileError(sources.filePath, `"skills" of agent "${name}" must list classes that extend WaldeSkill.`);
  }
  return Object.freeze(declared.map((skillClass) => {
    const skill = sources.projectSkills.find((candidate) => candidate.skillClass === skillClass);
    if (skill === undefined) {
      throw cloudFileError(sources.filePath, `"skills" of agent "${name}" lists the class "${skillClass.name}", which no file of dev/cloud/src/skills exports.`);
    }
    return Object.freeze({
      name: skill.name,
      skillClass,
      ...nameTools(new skillClass().tools, { ...sources, owner: `skill "${skill.name}"` }),
    });
  }));
}

/**
 * `AgentDefinitionReader` turns an agent into data, as `ToolDefinitionReader`
 * does for tools. `fromModule` applies the rules of the file and `fromClass`
 * those of the members. Both throw `WaldeConfigurationError` on the first
 * broken rule, with a message that starts with the file. That each tool is
 * listed once is `composeAgent`'s rule, and which tools of connectors a run
 * may call is `resolveRunConnectors`'s.
 */
export class AgentDefinitionReader {
  fromModule(moduleNamespace: object, sources: AgentSources): AgentDefinition {
    const agentClass = readClassOfFile({
      moduleNamespace,
      filePath: sources.filePath,
      baseClassName: 'WaldeAgent',
      isClass: isWaldeAgentClass,
    });
    return this.fromClass(agentClass, sources);
  }

  fromClass(agentClass: WaldeAgentClass, sources: AgentSources): AgentDefinition {
    const name = nameOfClassFile(sources.filePath);
    const agent = this.instantiate(agentClass, name, sources.filePath);
    const subject: AgentSubject = { name, sources };
    return Object.freeze({
      name,
      agentClass,
      instructions: readInstructions(agent, subject),
      ...readToolList(agent.tools, { ...sources, owner: `agent "${name}"` }),
      skills: readSkills(agent, subject),
      connectors: readConnectorList(agent.connectors, { filePath: sources.filePath, owner: `agent "${name}"` }),
    });
  }

  private instantiate(agentClass: WaldeAgentClass, name: string, filePath: string): WaldeAgent {
    try {
      return new agentClass();
    } catch (error) {
      throw cloudFileError(filePath, `agent "${name}" cannot be created: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}

