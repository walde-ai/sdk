import { AgentDefinitionReader } from '@/sdk/domain/entities/agent-definition-reader';
import { AgentProfileDefinitionReader } from '@/sdk/domain/entities/agent-profile-definition-reader';
import type { AgentStepDefinition } from '@/sdk/domain/entities/agent-step-definition';
import { AgentStepDefinitionReader } from '@/sdk/domain/entities/agent-step-definition-reader';
import { MAX_AGENT_STEP_INPUT_LENGTH } from '@/sdk/domain/entities/agent-limits';
import { type WaldeAgentStepClass, isWaldeAgentStepClass } from '@/sdk/domain/entities/agent-step';
import { cloudFileError, readClassOfFile } from '@/sdk/domain/entities/cloud-class-file';
import { type ComposedAgent, composeAgent } from '@/sdk/domain/entities/composed-agent';
import { composeGoalMessage } from '@/sdk/domain/entities/goal-message';
import { formatIssueList } from '@/sdk/domain/entities/input-issues';
import { parseWithSchema } from '@/sdk/domain/entities/parse-with-schema';
import type { ConnectorEntry } from '@/sdk/domain/entities/connector-use';
import { type AgentConversation, resolveRunChannel } from '@/sdk/domain/entities/resolve-run-channel';
import { type ProjectConnector, resolveRunConnectors } from '@/sdk/domain/entities/resolve-run-connectors';
import type { NamedToolClass } from '@/sdk/domain/entities/skill-definition-reader';
import { validateBoundValues } from '@/sdk/domain/entities/validate-bound-values';
import { WaldeTask } from '@/sdk/domain/entities/task';
import { type CallbackStepDefinition, CallbackStepDefinitionReader } from '@/sdk/domain/entities/workflow/callback-step-definition-reader';
import { type HumanStepDefinition, HumanStepDefinitionReader } from '@/sdk/domain/entities/workflow/human-step-definition-reader';
import { type WaitingStep, misplacedTask } from '@/sdk/domain/entities/workflow/misplaced-step';
import { type WaldeCallbackStepClass, isWaldeCallbackStepClass } from '@/sdk/domain/entities/workflow/walde-callback-step';
import { type WaldeHumanStepClass, isWaldeHumanStepClass } from '@/sdk/domain/entities/workflow/walde-human-step';
import type { NamedStepClass } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import type {
  CloudAgentStepDescriptor, CloudAgentStepInput, CloudAgentStepInputCheck, CloudTaskDescriptor, CloudWaitingStepDescriptor,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';

import { type AgentsModuleFile, type AgentsModuleSources, type AgentsOfProject, ReadAgentsModule, assertModelNeedsArePushed, assertNotesArePushed, modelNeedsOf } from './read-agents-module';
import { readTaskDescriptor } from './read-task-descriptor';

/** A module of the steps directory and the file it was loaded from. */
export interface StepsModuleFile {
  readonly moduleNamespace: object;
  readonly filePath: string;
}

/** What `ReadStepsModule` reads: every module of the directory, with what its steps may name. */
export interface ReadStepsModuleInput {
  readonly files: readonly StepsModuleFile[];
  readonly agents: AgentsOfProject;
  readonly projectTools: readonly NamedToolClass[];
  /** As in `AgentsModuleSources`. */
  readonly projectConnectors?: readonly ProjectConnector[];
  /** As in `AgentsModuleSources`. */
  readonly pushesNotes?: boolean;
  /** As in `AgentsModuleSources`. */
  readonly pushesModelNeeds?: boolean;
  /** True from a CLI that pushes how a step talks with a person. An older one would push the step without it. */
  readonly carriesConversations?: boolean;
  /** Hears each file that breaks a rule; the reading goes on with the others. */
  readonly report: (filePath: string, error: unknown) => void;
}

/** An agent step with its file, and everything its agent can do when it runs for the step. */
export interface AgentStepOfProject {
  readonly definition: AgentStepDefinition;
  readonly composed: ComposedAgent;
  /** The tools of connectors that a run of the step may call: the agent's and the step's own. */
  readonly connectors: readonly ConnectorEntry[];
  /** How the agent talks with a person when it runs for the step; null when it does not. */
  readonly conversation: AgentConversation | null;
  readonly filePath: string;
}

/** A step that waits for an answer with its file, and the task that asks. */
export interface WaitingStepOfProject<TDefinition extends CallbackStepDefinition | HumanStepDefinition> {
  readonly definition: TDefinition;
  readonly task: CloudTaskDescriptor;
  readonly filePath: string;
}

/** The steps of a project, by the class they extend. */
export interface StepsOfProject {
  readonly agentSteps: readonly AgentStepOfProject[];
  readonly callbackSteps: readonly WaitingStepOfProject<CallbackStepDefinition>[];
  readonly humanSteps: readonly WaitingStepOfProject<HumanStepDefinition>[];
}

/**
 * Reads the steps directory for the push's generated descriptor entry,
 * `walde dev` and `walde agent check`, so the three apply one rule set. Each
 * base class a step can extend has its definition reader here, and its list
 * in `StepsOfProject`.
 */
export class ReadStepsModule {
  constructor(
    private readonly agentStepReader: AgentStepDefinitionReader,
    private readonly callbackStepReader: CallbackStepDefinitionReader,
    private readonly humanStepReader: HumanStepDefinitionReader,
  ) {}

  execute(input: ReadStepsModuleInput): StepsOfProject {
    const agentSteps: AgentStepOfProject[] = [];
    const callbackSteps: WaitingStepOfProject<CallbackStepDefinition>[] = [];
    const humanSteps: WaitingStepOfProject<HumanStepDefinition>[] = [];
    for (const file of input.files) {
      const { filePath } = file;
      try {
        const stepClass = stepClassOf(file);
        if (isWaldeCallbackStepClass(stepClass)) {
          callbackSteps.push(waitingStepOf('callback', this.callbackStepReader.fromClass(stepClass, filePath), filePath));
        } else if (isWaldeHumanStepClass(stepClass)) {
          humanSteps.push(waitingStepOf('human', this.humanStepReader.fromClass(stepClass, filePath), filePath));
        } else {
          agentSteps.push(this.agentStepOf(file, input));
        }
      } catch (error) {
        input.report(filePath, error);
      }
    }
    return Object.freeze({ agentSteps: Object.freeze(agentSteps), callbackSteps: Object.freeze(callbackSteps), humanSteps: Object.freeze(humanSteps) });
  }

  private agentStepOf({ moduleNamespace, filePath }: StepsModuleFile, { agents, projectTools, projectConnectors, pushesNotes, pushesModelNeeds, carriesConversations }: ReadStepsModuleInput): AgentStepOfProject {
    const projectProfiles = agents.profiles.map(({ definition }) => definition);
    const definition = this.agentStepReader.fromModule(moduleNamespace, { filePath, projectTools, projectProfiles });
    // The step's profile was read against these agents, so its agent is one of them.
    const agent = agents.agents.map((candidate) => candidate.definition).find(({ name }) => name === definition.agent)!;
    const composed = composeAgent(agent, definition);
    assertNotesArePushed(composed, pushesNotes);
    assertModelNeedsArePushed(composed, pushesModelNeeds);
    const { conversation, ...callers } = resolveRunChannel({ filePath, agent, step: definition });
    if (conversation !== null && carriesConversations !== true) {
      throw cloudFileError(filePath, `step "${definition.name}" talks with a person, which this version of the Walde CLI does not know. Update the CLI.`);
    }
    const connectors = resolveRunConnectors({ ...callers, projectConnectors });
    const { name, stepClass, inputJsonSchema } = definition;
    validateBoundValues({
      user: `step "${name}"`, entries: connectors, connectors: projectConnectors, step: { name, inputSchema: new stepClass().inputSchema, inputJsonSchema },
    });
    return { definition, composed, connectors, conversation, filePath };
  }
}

function waitingStepOf<TDefinition extends CallbackStepDefinition | HumanStepDefinition>(
  kind: WaitingStep['kind'], definition: TDefinition, filePath: string,
): WaitingStepOfProject<TDefinition> {
  // No caller reaches the task over HTTP, so no user pool is read for it.
  return { definition, task: readTaskDescriptor(new definition.stepClass(), { filePath, sourceKind: kind, authPools: null }), filePath };
}

function isTaskOfTasksDirectory(value: unknown): boolean {
  return typeof value === 'function' && (value as { prototype?: unknown }).prototype instanceof WaldeTask
    && !isWaldeCallbackStepClass(value) && !isWaldeHumanStepClass(value);
}

type ProjectStepClass = WaldeAgentStepClass | WaldeCallbackStepClass | WaldeHumanStepClass;

function isStepClass(value: unknown): value is ProjectStepClass {
  return isWaldeAgentStepClass(value) || isWaldeCallbackStepClass(value) || isWaldeHumanStepClass(value);
}

/** The step class of a file. It refuses a file with none, and one with two. */
function stepClassOf({ moduleNamespace, filePath }: StepsModuleFile): ProjectStepClass {
  if (Object.values(moduleNamespace).some(isTaskOfTasksDirectory)) {
    throw misplacedTask(filePath);
  }
  return readClassOfFile({ moduleNamespace, filePath, baseClassName: 'WaldeAgentStep, WaldeCallbackStep or WaldeHumanStep', isClass: isStepClass });
}

/** The names of the step classes, which a workflow names by the class alone. */
export function namedStepClassesOf({ agentSteps, callbackSteps, humanSteps }: StepsOfProject): readonly NamedStepClass[] {
  return [
    ...agentSteps.map(({ conversation, definition: { stepClass, name } }): NamedStepClass => (
      Object.freeze({ kind: 'agent', stepClass, name, ...(conversation === null ? {} : { hasConversation: true }) })
    )),
    ...callbackSteps.map(({ definition: { stepClass, name, outputSchema } }): NamedStepClass => Object.freeze({ kind: 'callback', stepClass, name, outputSchema })),
    ...humanSteps.map(({ definition: { stepClass, name, human } }): NamedStepClass => Object.freeze({ kind: 'human', stepClass, name, human })),
  ];
}

/**
 * The steps directory as plain data, with the classes beside it for the
 * workflows. The push's generated descriptor entry calls it inside the child
 * process, after `readAgentsModule`, which has reported what is wrong with the agents.
 */
export function readStepsModule(input: AgentsModuleSources & Pick<ReadStepsModuleInput, 'files' | 'carriesConversations' | 'report'> & {
  readonly agentFiles: readonly AgentsModuleFile[];
  /** An input that the step it names reads. */
  readonly agentStepInput?: CloudAgentStepInput;
}): {
  readonly agentSteps: readonly CloudAgentStepDescriptor[];
  readonly callbackSteps: readonly CloudWaitingStepDescriptor[];
  readonly humanSteps: readonly CloudWaitingStepDescriptor[];
  readonly classes: readonly NamedStepClass[];
} {
  const { files, agentFiles, projectTools, projectSkills, projectConnectors, pushesNotes, pushesModelNeeds, pushesVoices, carriesConversations, report, agentStepInput } = input;
  const agents = new ReadAgentsModule(new AgentDefinitionReader(), new AgentProfileDefinitionReader())
    .execute({ files: agentFiles, projectTools, projectSkills, projectConnectors, pushesNotes, pushesModelNeeds, pushesVoices, report: () => undefined });
  const steps = new ReadStepsModule(new AgentStepDefinitionReader(), new CallbackStepDefinitionReader(), new HumanStepDefinitionReader())
    .execute({ files, agents, projectTools, projectConnectors, pushesNotes, pushesModelNeeds, carriesConversations, report });
  const agentSteps = steps.agentSteps.flatMap((step): CloudAgentStepDescriptor[] => {
    const descriptor = agentStepDescriptorOf(step);
    if (agentStepInput?.step !== step.definition.name) {
      return [descriptor];
    }
    try {
      return [{ ...descriptor, inputCheck: checkInput(step, agentStepInput.input) }];
    } catch (error) {
      report(step.filePath, error);
      return [];
    }
  });
  return { agentSteps, callbackSteps: steps.callbackSteps.map(taskOfStep), humanSteps: steps.humanSteps.map(taskOfStep), classes: namedStepClassesOf(steps) };
}

function taskOfStep({ task, filePath }: CloudWaitingStepDescriptor): CloudWaitingStepDescriptor {
  return { task, filePath };
}

/** What the step makes of an input, as a run does. It throws an error of the step's file when the schema itself fails. */
function checkInput({ definition: { stepClass, goal, name }, filePath }: AgentStepOfProject, input: unknown): CloudAgentStepInputCheck {
  const length = jsonLengthOf(input);
  if (length > MAX_AGENT_STEP_INPUT_LENGTH) {
    return { kind: 'invalid', text: `it has ${length} characters as JSON; the limit is ${MAX_AGENT_STEP_INPUT_LENGTH}.` };
  }
  const parsed = parseWithSchema(new stepClass().inputSchema, input);
  switch (parsed.kind) {
    case 'valid': {
      const parsedLength = jsonLengthOf(parsed.value);
      return parsedLength > MAX_AGENT_STEP_INPUT_LENGTH
        ? { kind: 'invalid', text: `it has ${parsedLength} characters as JSON once the schema has read it; the limit is ${MAX_AGENT_STEP_INPUT_LENGTH}.` }
        : { kind: 'valid', firstMessage: composeGoalMessage(goal, parsed.value) };
    }
    case 'invalid':
      return { kind: 'invalid', text: formatIssueList(parsed.issues) };
    case 'failed':
      throw cloudFileError(filePath, `"inputSchema" of step "${name}" cannot read the input. ${parsed.text}`);
  }
}

function jsonLengthOf(value: unknown): number {
  return (JSON.stringify(value) ?? '').length;
}

/** An agent step as plain data, which the push's child process writes as JSON. */
export function agentStepDescriptorOf({ definition, composed, connectors, conversation, filePath }: AgentStepOfProject): CloudAgentStepDescriptor {
  const { stepClass, tools: _tools, notes: _notes, fileViewing: _fileViewing, ...data } = definition;
  return Object.freeze({
    ...data,
    tools: Object.freeze(composed.tools.map(({ toolName, source }) => Object.freeze({ toolName, source }))),
    note: composed.note,
    permissions: composed.permissions,
    connectors,
    conversation,
    ...modelNeedsOf(composed),
    filePath,
    className: stepClass.name,
  });
}
