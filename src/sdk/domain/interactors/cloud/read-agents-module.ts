import { isWaldeAgentClass } from '@/sdk/domain/entities/agent';
import type { AgentDefinition, AgentProfileDefinition } from '@/sdk/domain/entities/agent-definition';
import { AgentDefinitionReader, type NamedSkillClass } from '@/sdk/domain/entities/agent-definition-reader';
import { isWaldeAgentProfileClass } from '@/sdk/domain/entities/agent-profile';
import { AgentProfileDefinitionReader, assertDistinctChatHandles, assertOneAgentForEachPool } from '@/sdk/domain/entities/agent-profile-definition-reader';
import { cloudFileError } from '@/sdk/domain/entities/cloud-class-file';
import { type ComposedAgent, composeAgent } from '@/sdk/domain/entities/composed-agent';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import { resolveRunChannel } from '@/sdk/domain/entities/resolve-run-channel';
import { type ProjectConnector, resolveRunConnectors } from '@/sdk/domain/entities/resolve-run-connectors';
import type { NamedToolClass } from '@/sdk/domain/entities/skill-definition-reader';
import { validateBoundValues } from '@/sdk/domain/entities/validate-bound-values';
import type { CloudAgentDescriptor, CloudAgentProfileDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

import { checkBoundValueOfPools } from './check-bound-value-sources';

/** A module of the agents directory and the file it was loaded from. */
export interface AgentsModuleFile {
  readonly moduleNamespace: object;
  readonly filePath: string;
}

/** What the agents of a project are made of. */
export interface AgentsModuleSources {
  readonly projectTools: readonly NamedToolClass[];
  readonly projectSkills: readonly NamedSkillClass[];
  /** The connectors of the project, which name the ones an agent uses. An older CLI gives none, and every use is refused. */
  readonly projectConnectors?: readonly ProjectConnector[];
  /** Whether the CLI writes the notes of an agent in the manifest. An older one says nothing, and a note is refused. */
  readonly pushesNotes?: boolean;
  /** Whether the CLI writes in the manifest what an agent needs of its model. An older one says nothing, and a need is refused. */
  readonly pushesModelNeeds?: boolean;
  /** Whether the CLI writes the voice of a profile in the manifest. An older one says nothing, and a voice is refused. */
  readonly pushesVoices?: boolean;
}

/**
 * Which of the two classes a file of the agents directory exports. The
 * directory holds both, so the exported class decides, and a file with
 * neither, or with more than one, is refused.
 */
export function agentsModuleKindOf({ moduleNamespace, filePath }: AgentsModuleFile): 'agent' | 'profile' {
  const exported = [...new Set(Object.values(moduleNamespace))];
  const agents = exported.filter(isWaldeAgentClass);
  const profiles = exported.filter(isWaldeAgentProfileClass);
  if (agents.length + profiles.length !== 1) {
    throw cloudFileError(filePath, 'The file must export exactly one class that extends WaldeAgent or WaldeAgentProfile.');
  }
  return agents.length === 1 ? 'agent' : 'profile';
}

/** An older CLI would push the agent without its note tool, and say nothing. */
export function assertNotesArePushed({ name, note }: Pick<ComposedAgent, 'name' | 'note'>, pushesNotes: boolean | undefined): void {
  if (note !== null && pushesNotes !== true) {
    throw new WaldeConfigurationError(`The agent "${name}" leaves notes, which this version of the Walde CLI does not know. Update the CLI.`, { agent: name });
  }
}

/** An older CLI would push the agent to a model that cannot run it, and say nothing. */
export function assertModelNeedsArePushed({ name, modelNeeds }: Pick<ComposedAgent, 'name' | 'modelNeeds'>, pushesModelNeeds: boolean | undefined): void {
  if (modelNeeds.length > 0 && pushesModelNeeds !== true) {
    throw new WaldeConfigurationError(`The agent "${name}" says what it needs of its model, which this version of the Walde CLI does not know. Update the CLI.`, { agent: name });
  }
}

/** An older CLI would push the profile without its voice, and say nothing. */
function assertVoiceIsPushed({ name, voice }: Pick<AgentProfileDefinition, 'name' | 'voice'>, pushesVoices: boolean | undefined): void {
  if (voice !== undefined && pushesVoices !== true) {
    throw new WaldeConfigurationError(`The profile "${name}" declares a voice, which this version of the Walde CLI does not know. Update the CLI.`, { profile: name });
  }
}

/** What an agent needs of its model, as a member of its descriptor. */
export function modelNeedsOf({ modelNeeds }: Pick<ComposedAgent, 'modelNeeds'>): Pick<CloudAgentDescriptor, 'modelNeeds'> {
  return modelNeeds.length === 0 ? {} : { modelNeeds };
}

/** What `ReadAgentsModule` reads: every module of the directory, with the tools and the skills its agents may list. */
export interface ReadAgentsModuleInput extends AgentsModuleSources {
  readonly files: readonly AgentsModuleFile[];
  /** Hears each file that breaks a rule; the reading goes on with the others. */
  readonly report: (filePath: string, error: unknown) => void;
}

/** An agent with its file, and the tools of connectors that each of its runs may call. */
export interface AgentOfProject {
  readonly definition: AgentDefinition;
  readonly connectors: readonly ConnectorEntry[];
  readonly filePath: string;
}

/** The agents and the profiles of a project, each beside its file. */
export interface AgentsOfProject {
  readonly agents: readonly AgentOfProject[];
  readonly profiles: readonly { readonly definition: AgentProfileDefinition; readonly filePath: string }[];
}

/**
 * Reads the agents directory for the push's generated descriptor entry,
 * `walde dev` and `walde agent check`, so the three apply one rule set. A
 * profile names an agent by its class, so the agents are read first whatever
 * the order of the files.
 */
export class ReadAgentsModule {
  constructor(
    private readonly agentReader: AgentDefinitionReader,
    private readonly profileReader: AgentProfileDefinitionReader,
  ) {}

  execute(input: ReadAgentsModuleInput): AgentsOfProject {
    const { projectTools, projectSkills, projectConnectors, pushesNotes, pushesModelNeeds, pushesVoices } = input;
    const files = this.readEach(input.files, input, (file) => ({ ...file, kind: agentsModuleKindOf(file) }));
    const agents = this.readEach(files.filter(({ kind }) => kind === 'agent'), input, ({ moduleNamespace, filePath }) => {
      const definition = this.agentReader.fromModule(moduleNamespace, { filePath, projectTools, projectSkills });
      const composed = composeAgent(definition);
      assertNotesArePushed(composed, pushesNotes);
      assertModelNeedsArePushed(composed, pushesModelNeeds);
      const { agent } = resolveRunChannel({ filePath, agent: definition });
      const connectors = resolveRunConnectors({ agent, projectConnectors });
      validateBoundValues({ user: `agent "${definition.name}"`, entries: connectors, connectors: projectConnectors, step: null });
      return { definition, connectors, filePath };
    });
    const projectAgents = agents.map(({ definition }) => definition);
    const profiles = this.readEach(files.filter(({ kind }) => kind === 'profile'), input, ({ moduleNamespace, filePath }) => {
      const definition = this.profileReader.fromModule(moduleNamespace, { filePath, projectAgents });
      assertVoiceIsPushed(definition, pushesVoices);
      checkBoundValueOfPools(definition, { filePath, connectors: agents.filter(({ definition: { name } }) => name === definition.agent).flatMap(({ connectors }) => connectors) });
      return { definition, filePath };
    });
    if (profiles.length > 0) {
      const definitions = profiles.map(({ definition }) => definition);
      this.readEach(profiles.slice(-1), input, () => assertDistinctChatHandles(definitions));
      this.readEach(profiles.slice(-1), input, () => assertOneAgentForEachPool(definitions));
    }
    return Object.freeze({ agents: Object.freeze(agents), profiles: Object.freeze(profiles) });
  }

  /** What `read` answers for each file; one that throws is reported and left out. */
  private readEach<TFile extends { readonly filePath: string }, TRead>(
    files: readonly TFile[],
    { report }: Pick<ReadAgentsModuleInput, 'report'>,
    read: (file: TFile) => TRead,
  ): TRead[] {
    return files.flatMap((file) => {
      try {
        return [read(file)];
      } catch (error) {
        report(file.filePath, error);
        return [];
      }
    });
  }
}

/** The agents directory as plain data. The push's generated descriptor entry calls it inside the child process. */
export function readAgentsModule(input: ReadAgentsModuleInput): {
  readonly agents: readonly CloudAgentDescriptor[];
  readonly profiles: readonly CloudAgentProfileDescriptor[];
} {
  const { agents, profiles } = new ReadAgentsModule(new AgentDefinitionReader(), new AgentProfileDefinitionReader()).execute(input);
  return {
    agents: agents.map(agentDescriptorOf),
    profiles: profiles.map(({ definition, filePath }) => agentProfileDescriptorOf(definition, filePath)),
  };
}

/** An agent as plain data, which the push's child process writes as JSON. */
export function agentDescriptorOf({ definition, connectors, filePath }: AgentOfProject): CloudAgentDescriptor {
  const composed = composeAgent(definition);
  return Object.freeze({
    name: definition.name,
    instructions: definition.instructions,
    tools: Object.freeze(composed.tools.map(({ toolName, source }) => Object.freeze({ toolName, source }))),
    note: composed.note,
    skills: Object.freeze(composed.skills.map(({ name }) => name)),
    permissions: composed.permissions,
    connectors,
    ...modelNeedsOf(composed),
    filePath,
    className: definition.agentClass.name,
  });
}

/** A profile as plain data. */
export function agentProfileDescriptorOf(definition: AgentProfileDefinition, filePath: string): CloudAgentProfileDescriptor {
  const { profileClass, ...data } = definition;
  return Object.freeze({ ...data, filePath, className: profileClass.name });
}
