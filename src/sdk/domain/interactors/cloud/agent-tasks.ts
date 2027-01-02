import { AGENT_TASK_KIND, chatTaskNameOf, stepTaskNameOf } from '@/sdk/domain/entities/agent-task-name';
import { PUBLIC_CLOUD_API_AUTH_RULE } from '@/sdk/domain/entities/cloud-api-auth-rule';
import type { WaldeNoteRecipient } from '@/sdk/domain/entities/inbox';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { BundleAgentInput, BundleToolFile } from '@/sdk/domain/ports/out/bundle-builder';
import type {
  CloudAgentDescriptor,
  CloudAgentProfileDescriptor,
  CloudAgentStepDescriptor,
  CloudAgentTaskDescriptor,
  CloudDescriptor,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/** What the push builds for one profile with a chat, or for one agent step: its manifest entry, and what its bundle holds. */
export interface AgentTask {
  readonly descriptor: CloudAgentTaskDescriptor;
  readonly bundle: BundleAgentInput;
}

/** The entry of a list the descriptor's own reader named, so a missing one is a broken descriptor. */
function required<T>(value: T | undefined, what: string): T {
  if (value === undefined) {
    throw new WaldeSystemError(`The descriptor names ${what} and does not hold it`, undefined, { what });
  }
  return value;
}

function filesOf(composed: CloudAgentDescriptor['tools'], tools: CloudDescriptor['tools']): readonly BundleToolFile[] {
  return composed.map(({ toolName }) => {
    const { fileName, className, filePath } = required(tools.find((tool) => tool.toolName === toolName), `the tool "${toolName}"`);
    return { fileName, className, filePath };
  });
}

/** The member of a task's source that says who receives its notes; none for a task that leaves none. */
function noteOf({ note }: Pick<CloudAgentDescriptor, 'note'>): { readonly noteRecipient?: WaldeNoteRecipient } {
  return note === null ? {} : { noteRecipient: note.recipient };
}

/** The member of a task's source that says what its runs need of the model; none for a task that needs nothing. */
function modelNeedsOf({ modelNeeds }: Pick<CloudAgentDescriptor, 'modelNeeds'>): Pick<CloudAgentDescriptor, 'modelNeeds'> {
  return modelNeeds === undefined ? {} : { modelNeeds };
}

/** The member of a task's source that says how the agent sounds; none for a profile that declares no voice, whose entry stays as it was. */
function voiceOf({ voice }: Pick<CloudAgentProfileDescriptor, 'voice'>): Pick<CloudAgentProfileDescriptor, 'voice'> {
  return voice === undefined ? {} : { voice };
}

function skillsOf(agent: CloudAgentDescriptor, skills: CloudDescriptor['skills']): BundleAgentInput['skills'] {
  return agent.skills.map((skillName) => {
    const { name, className, filePath, description, text } = required(skills.find((skill) => skill.name === skillName), `the skill "${skillName}"`);
    return { name, className, filePath, description, text };
  });
}

type AgentsOfDescriptor = Pick<CloudDescriptor, 'agents' | 'agentProfiles' | 'agentSteps' | 'tools' | 'skills'>;

/**
 * The parts every task of an agent has. The task has no trigger, because
 * Walde starts it, for a person or for a workflow, and declares no
 * environment, because a tool reads none.
 */
function taskOf(profile: CloudAgentProfileDescriptor, descriptor: AgentsOfDescriptor) {
  const agent = required(descriptor.agents.find((candidate) => candidate.name === profile.agent), `the agent "${profile.agent}"`);
  return {
    agent,
    common: { kind: AGENT_TASK_KIND, triggers: [], auth: PUBLIC_CLOUD_API_AUTH_RULE, environment: [], runtime: profile.runtime },
    source: { agent: agent.name, profile: profile.name, model: profile.model, ...voiceOf(profile) },
    bundle: {
      agent: { name: agent.name, className: agent.className, filePath: agent.filePath, connectors: agent.connectors },
      profile: { name: profile.name, className: profile.className, filePath: profile.filePath },
      tools: filesOf(agent.tools, descriptor.tools),
      skills: skillsOf(agent, descriptor.skills),
    },
  } as const;
}

function chatTaskOf(profile: CloudAgentProfileDescriptor, descriptor: AgentsOfDescriptor): AgentTask[] {
  if (profile.chat === null) {
    return [];
  }
  const { agent, common, source, bundle } = taskOf(profile, descriptor);
  const name = chatTaskNameOf(profile.name);
  return [{
    descriptor: Object.freeze({ ...common, name, permissions: agent.permissions, connectors: agent.connectors, agent: Object.freeze({ ...source, ...noteOf(agent), ...modelNeedsOf(agent), source: 'chat', chat: profile.chat }) }),
    bundle: { ...bundle, taskName: name },
  }];
}

function stepTaskOf(step: CloudAgentStepDescriptor, descriptor: AgentsOfDescriptor): AgentTask {
  const profile = required(descriptor.agentProfiles.find((candidate) => candidate.name === step.profile), `the profile "${step.profile}"`);
  const { agent, common, source, bundle } = taskOf(profile, descriptor);
  const name = stepTaskNameOf(step.name);
  const { className, filePath, goal, inputJsonSchema, outputJsonSchema } = step;
  const tools = filesOf(step.tools.filter((tool) => tool.source.kind === 'step'), descriptor.tools);
  // No tool is on both lists, so what the agent does not allow is the step's own.
  const connectors = step.connectors.filter((entry) => !agent.connectors.some((other) => other.connector === entry.connector && other.tool === entry.tool));
  return {
    descriptor: Object.freeze({ ...common, name, permissions: step.permissions, connectors: step.connectors, agent: Object.freeze({ ...source, ...noteOf(step), ...modelNeedsOf(step), source: 'step', step: Object.freeze({ name: step.name, conversation: step.conversation }) }) }),
    bundle: { ...bundle, taskName: name, step: { name: step.name, className, filePath, goal, inputJsonSchema, outputJsonSchema, tools, connectors, noteRecipient: step.note?.source.kind === 'step' ? step.note.recipient : null } },
  };
}

/**
 * The tasks of a project's agents: one per profile that offers a chat, and
 * one per agent step, whether or not a workflow uses it. A profile without
 * either deploys nothing by itself. A chat may do what the tools of its agent
 * need, and a step also what its own tools need, so a tool added by one step
 * widens no other task.
 */
export function agentTasksOf(descriptor: AgentsOfDescriptor): readonly AgentTask[] {
  return [
    ...descriptor.agentProfiles.flatMap((profile) => chatTaskOf(profile, descriptor)),
    ...descriptor.agentSteps.map((step) => stepTaskOf(step, descriptor)),
  ];
}
