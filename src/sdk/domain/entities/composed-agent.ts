import { WaldeConfigurationError } from '@/sdk/domain/errors';

import type { AgentDefinition, AgentSkill } from './agent-definition';
import { type WaldePermissionEntry, WaldeGrantSet } from './grant/walde-grant-set';
import { NOTE_TOOL_NAME, type WaldeNoteRecipient } from './inbox';
import { type AgentModelNeed, WALDE_MODEL_CAPABILITIES, type WaldeModelCapability } from './model-capability';
import type { ListedTool, ToolList } from './tool-list-reader';

/** Where an agent has a tool from. A connector adds a kind of its own. */
export type AgentToolSource =
  | { readonly kind: 'own' }
  | { readonly kind: 'skill'; readonly name: string }
  | { readonly kind: 'step'; readonly name: string };

/** The step of a workflow an agent runs for, with the tools it adds. */
export interface AgentStepTools extends ToolList {
  readonly name: string;
}

/** The note tool of an agent: who receives its notes, and the place it came from. */
export interface ComposedAgentNote {
  readonly recipient: WaldeNoteRecipient;
  readonly source: AgentToolSource;
}

/** A tool of an agent with the place it came from. */
export interface ComposedAgentTool extends ListedTool {
  /** What the model must be able to perceive. */
  readonly needs: readonly WaldeModelCapability[];
  readonly source: AgentToolSource;
}

/** Everything an agent can do when it runs. */
export interface ComposedAgent {
  readonly name: string;
  /** The tools of the agent's own list, then those of each skill, then those of the step, in the order they are declared. */
  readonly tools: readonly ComposedAgentTool[];
  /** Null for an agent that leaves no notes. */
  readonly note: ComposedAgentNote | null;
  readonly skills: readonly AgentSkill[];
  /** The parts of the built-in viewing of files that the agent requires, from every list. */
  readonly fileViewing: readonly WaldeModelCapability[];
  /** What it needs of its model: the tools with needs in their order, then the viewing of files. */
  readonly modelNeeds: readonly AgentModelNeed[];
  /** The grants of every tool, merged and sorted: what the role of the agent's task may do. */
  readonly permissions: readonly WaldePermissionEntry[];
}

/** Two places of one tool, as the end of the refusal's sentence. */
function placesOf(first: AgentToolSource, second: AgentToolSource): string {
  const [one, other] = [first, second].map((source) => (source.kind === 'skill' ? `the skill "${source.name}"` : 'its own list'));
  return one === other ? `both from ${one}` : `one from ${one}, one from ${other}`;
}

/** What is wrong when `second` names a tool that `first` names already. The tools of the step come last. */
function describeClash(agentName: string, toolName: string, { first, second }: { readonly first: AgentToolSource; readonly second: AgentToolSource }): string {
  if (second.kind !== 'step') {
    return `Agent "${agentName}" has two tools named "${toolName}": ${placesOf(first, second)}. Keep one.`;
  }
  if (first.kind === 'step') {
    return `Step "${second.name}" has two tools named "${toolName}": ${placesOf(first, second)}. Keep one.`;
  }
  const place = first.kind === 'own' ? 'the agent\'s own list' : `the agent's skill "${first.name}"`;
  return `Step "${second.name}" and agent "${agentName}" both have a tool named "${toolName}": one from the step, one from ${place}. Keep one.`;
}

function assertEachToolOnce(agentName: string, tools: readonly Pick<ComposedAgentTool, 'toolName' | 'source'>[]): void {
  const sources = new Map<string, AgentToolSource>();
  for (const { toolName, source } of tools) {
    const first = sources.get(toolName);
    if (first !== undefined) {
      throw new WaldeConfigurationError(describeClash(agentName, toolName, { first, second: source }), { agent: agentName, tool: toolName });
    }
    sources.set(toolName, source);
  }
}

/** Only a step has an input, so only its own list can name a field of it. */
function assertNoteHasInput(agentName: string, { recipient, source }: ComposedAgentNote): void {
  if (recipient.kind === 'input' && source.kind !== 'step') {
    throw new WaldeConfigurationError(
      `Agent "${agentName}": WaldeUser.fromInput(${JSON.stringify(recipient.field)}) needs the input of a step. List the note on the step, or name another recipient.`,
      { agent: agentName, field: recipient.field },
    );
  }
}

function assertEachSkillOnce(agent: AgentDefinition): void {
  const seen = new Set<string>();
  for (const { name } of agent.skills) {
    if (seen.has(name)) {
      throw new WaldeConfigurationError(`Agent "${agent.name}" lists the skill "${name}" twice.`, { agent: agent.name, skill: name });
    }
    seen.add(name);
  }
}

/** The step that adds what comes from `source`; null for what the agent has itself. */
function stepNameOf(source: AgentToolSource): string | null {
  return source.kind === 'step' ? source.name : null;
}

/** What each list requires of the viewing of files. A step names only what the agent does not require already. */
function fileViewingNeedsOf(lists: readonly (Pick<ToolList, 'fileViewing'> & { readonly source: AgentToolSource })[]): readonly AgentModelNeed[] {
  const partsOf = (isStep: boolean): readonly WaldeModelCapability[] => (
    lists.filter(({ source }) => (source.kind === 'step') === isStep).flatMap(({ fileViewing }) => fileViewing)
  );
  const own = WALDE_MODEL_CAPABILITIES.filter((capability) => partsOf(false).includes(capability));
  const added = WALDE_MODEL_CAPABILITIES.filter((capability) => partsOf(true).includes(capability) && !own.includes(capability));
  const step = lists.map(({ source }) => stepNameOf(source)).find((name) => name !== null) ?? null;
  return [{ needs: own, step: null }, { needs: added, step }]
    .filter(({ needs }) => needs.length > 0)
    .map(({ needs, step: name }) => Object.freeze({ tool: null, needs: Object.freeze(needs), required: true, step: name }));
}

/**
 * Joins what an agent declares into what it has when it runs: its tools with
 * the place each came from, its skills, and the union of the grants. It is the
 * one place where the rule that each tool is listed once lives: a name from two
 * places is refused, even when both name the same class, because the model
 * would see it twice. The tools of a step join those of the agent for the
 * task of that step alone.
 */
export function composeAgent(agent: AgentDefinition, step?: AgentStepTools): ComposedAgent {
  assertEachSkillOnce(agent);
  const lists: readonly (ToolList & { readonly source: AgentToolSource })[] = [
    { ...agent, source: { kind: 'own' } },
    ...agent.skills.map((skill) => ({ ...skill, source: { kind: 'skill' as const, name: skill.name } })),
    ...(step === undefined ? [] : [{ ...step, source: { kind: 'step' as const, name: step.name } }]),
  ];
  const tools = lists.flatMap((list): ComposedAgentTool[] => list.tools.map((tool) => ({ ...tool, needs: new tool.toolClass().needs, source: list.source })));
  const notes = lists.flatMap((list): ComposedAgentNote[] => list.notes.map((recipient) => Object.freeze({ recipient, source: list.source })));
  assertEachToolOnce(agent.name, lists.flatMap(({ source }) => [
    ...tools.filter((tool) => tool.source === source),
    ...notes.filter((note) => note.source === source).map(() => ({ toolName: NOTE_TOOL_NAME, source })),
  ]));
  notes.forEach((note) => assertNoteHasInput(agent.name, note));
  const grants = tools.flatMap(({ toolClass }) => [...new toolClass().permissions]);
  const fileViewingNeeds = fileViewingNeedsOf(lists);
  const toolNeeds = tools.filter(({ needs }) => needs.length > 0)
    .map(({ toolName, needs, isRequired, source }): AgentModelNeed => Object.freeze({ tool: toolName, needs, required: isRequired, step: stepNameOf(source) }));
  return Object.freeze({
    name: agent.name,
    tools: Object.freeze(tools.map((tool) => Object.freeze(tool))),
    note: notes[0] ?? null,
    skills: agent.skills,
    fileViewing: Object.freeze(fileViewingNeeds.flatMap(({ needs }) => needs)),
    modelNeeds: Object.freeze([...toolNeeds, ...fileViewingNeeds]),
    permissions: Object.freeze([...WaldeGrantSet.fromPermissions(grants, agent.name).entries()]),
  });
}
