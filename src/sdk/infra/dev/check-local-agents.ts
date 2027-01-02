import type { AgentProfileDefinition } from '@/sdk/domain/entities/agent-definition';
import { AgentDefinitionReader, type NamedSkillClass } from '@/sdk/domain/entities/agent-definition-reader';
import { AgentProfileDefinitionReader } from '@/sdk/domain/entities/agent-profile-definition-reader';
import { AgentStepDefinitionReader } from '@/sdk/domain/entities/agent-step-definition-reader';
import { CallbackStepDefinitionReader } from '@/sdk/domain/entities/workflow/callback-step-definition-reader';
import { HumanStepDefinitionReader } from '@/sdk/domain/entities/workflow/human-step-definition-reader';
import { composeAgent } from '@/sdk/domain/entities/composed-agent';
import { ConnectorDefinitionReader } from '@/sdk/domain/entities/connector-definition-reader';
import type { ProjectConnector } from '@/sdk/domain/entities/resolve-run-connectors';
import { skillDocumentPathOf } from '@/sdk/domain/entities/skill-document';
import type { NamedToolClass } from '@/sdk/domain/entities/skill-definition-reader';
import { type AgentsModuleFile, ReadAgentsModule } from '@/sdk/domain/interactors/cloud/read-agents-module';
import { ReadStepsModule, type StepsOfProject } from '@/sdk/domain/interactors/cloud/read-steps-module';
import { listAgentFiles, listConnectorFiles, listStepFiles } from '@/sdk/infra/adapters/cloud-source-files';
import { FileSkillDocumentReader } from '@/sdk/infra/adapters/file-skill-document-reader';

import { importCloudModule } from './import-cloud-module';

export interface CheckLocalAgentsParams {
  /** `dev/cloud/src/agents`, existing or not. */
  readonly agentsDirectory: string;
  /** `dev/cloud/src/steps`, existing or not. */
  readonly stepsDirectory: string;
  /** `dev/cloud/src/connectors`, existing or not. */
  readonly connectorsDirectory: string;
  readonly projectTools: readonly NamedToolClass[];
  readonly projectSkills: readonly NamedSkillClass[];
  readonly displayPath: (filePath: string) => string;
}

/** The steps of a project, and the profiles whose limits its agent steps have. */
export interface LocalSteps {
  readonly steps: StepsOfProject;
  readonly profiles: readonly AgentProfileDefinition[];
}

function counted(count: number, noun: string): string {
  return `${count} ${noun}${count === 1 ? '' : 's'}`;
}

async function loadModules(filePaths: readonly string[]): Promise<readonly AgentsModuleFile[]> {
  const files: AgentsModuleFile[] = [];
  for (const filePath of filePaths) {
    files.push({ moduleNamespace: await importCloudModule(filePath), filePath });
  }
  return files;
}

/** The connectors that the agents may name. They are read for a project with agents alone: nothing else local needs them. */
async function readConnectors(connectorsDirectory: string): Promise<readonly ProjectConnector[]> {
  const documents = new FileSkillDocumentReader();
  return (await loadModules(await listConnectorFiles(connectorsDirectory))).map(({ moduleNamespace, filePath }) => {
    const { connectorClass, name, tools } = new ConnectorDefinitionReader()
      .fromModule(moduleNamespace, { filePath, document: documents.read(skillDocumentPathOf(filePath)) });
    return { connectorClass, name, tools: tools.map(({ key }) => key) };
  });
}

/**
 * Checks the agents, the profiles and the steps of a project under
 * `walde dev` with the push's rules, and prints one line for each. The first
 * broken rule stops the start; a change of a file starts the server again, as
 * a change of any module does. It answers the step classes, which the
 * workflows name.
 */
export async function checkLocalAgents(params: CheckLocalAgentsParams): Promise<LocalSteps> {
  const { agentsDirectory, stepsDirectory, connectorsDirectory, projectTools, projectSkills, displayPath } = params;
  const report = (_filePath: string, error: unknown): void => {
    throw error;
  };
  const agentFiles = await listAgentFiles(agentsDirectory);
  const projectConnectors = agentFiles.length === 0 ? [] : await readConnectors(connectorsDirectory);
  const project = new ReadAgentsModule(new AgentDefinitionReader(), new AgentProfileDefinitionReader())
    .execute({ files: await loadModules(agentFiles), projectTools, projectSkills, projectConnectors, pushesNotes: true, pushesModelNeeds: true, pushesVoices: true, report });
  const { agents, profiles } = project;
  for (const { definition, filePath } of agents) {
    const { tools, skills } = composeAgent(definition);
    console.log(`Local agent: ${definition.name}  ${counted(tools.length, 'tool')}, ${counted(skills.length, 'skill')}  ${displayPath(filePath)}`);
  }
  for (const { definition, filePath } of profiles) {
    const chat = definition.chat === null ? 'no chat' : `@${definition.chat.handle}`;
    console.log(`Local agent profile: ${definition.name}  agent ${definition.agent}, ${chat}  ${displayPath(filePath)}`);
  }
  const steps = new ReadStepsModule(new AgentStepDefinitionReader(), new CallbackStepDefinitionReader(), new HumanStepDefinitionReader())
    .execute({ files: await loadModules(await listStepFiles(stepsDirectory)), agents: project, projectTools, projectConnectors, pushesNotes: true, pushesModelNeeds: true, carriesConversations: true, report });
  for (const { definition, composed, filePath } of steps.agentSteps) {
    console.log(`Local agent step: ${definition.name}  profile ${definition.profile}, ${counted(composed.tools.length, 'tool')}  ${displayPath(filePath)}`);
  }
  for (const { definition, filePath } of steps.callbackSteps) {
    console.log(`Local callback step: ${definition.name}  ${displayPath(filePath)}`);
  }
  for (const { definition, filePath } of steps.humanSteps) {
    console.log(`Local human step: ${definition.name}  ${displayPath(filePath)}`);
  }
  return { steps, profiles: profiles.map(({ definition }) => definition) };
}
