import type { CompiledWorkflowStep } from './workflow/compiled-workflow';

/** The part of a step that says where its values come from and go to. A step that was compiled before loops has no `source` and no `forEach`. */
export interface StepWithFields extends Pick<CompiledWorkflowStep, 'key' | 'kind' | 'writes'> {
  readonly reads: readonly { readonly field: string; readonly source?: 'state' | 'item-field' | 'item' }[];
  readonly forEach?: {
    /** Leads from the state to the list. */
    readonly path: readonly string[];
    readonly collect: { readonly field: string; readonly fields: readonly string[] } | null;
  } | null;
}

/** Where a step finds an input value in the state. */
export interface ValueSource {
  /** The field of the state that holds the value, or the list with it. */
  readonly field: string;
  /** The list whose items hold the value, as a path with dots, or null when the field is the value. */
  readonly list: string | null;
}

export interface AgentWriters {
  readonly source: ValueSource;
  /** The keys of the agent steps that write there. */
  readonly writers: readonly string[];
}

export interface AgentWritersToFind {
  readonly steps: readonly StepWithFields[];
  /** The step that receives the value. */
  readonly reader: StepWithFields;
  /** The name of the value among the inputs of that step. */
  readonly name: string;
}

/** `itemField` is the field of the items that is read, or null when any part of them counts. */
type ReadSource = ValueSource & { readonly itemField: string | null };

/**
 * The agent steps that write what another step receives under a name, wherever
 * they stand: a transition can lead back, so a later step counts, and so does
 * the one that reads the value. A loop reads a value from the items of a list,
 * and writes the list that collects its results. A code step that copies what
 * an agent wrote is not found.
 */
export function findAgentWriters({ steps, reader, name }: AgentWritersToFind): AgentWriters {
  const source = sourceOf(reader, name);
  const { field, list } = source;
  return { source: { field, list }, writers: steps.filter((step) => step.kind === 'agent' && writesTo(step, source)).map(({ key }) => key) };
}

function sourceOf({ reads, forEach = null }: StepWithFields, name: string): ReadSource {
  const { source = 'state' } = reads.find(({ field }) => field === name) ?? {};
  if (forEach === null || source === 'state') {
    return { field: name, list: null, itemField: null };
  }
  const { path } = forEach;
  // What a loop collects goes to a list at the top level, so only there does the field of an item say more.
  return { field: path[0], list: path.join('.'), itemField: source === 'item-field' && path.length === 1 ? name : null };
}

function writesTo({ writes, forEach = null }: StepWithFields, { field, itemField }: ReadSource): boolean {
  const collect = forEach === null ? null : forEach.collect;
  return writes.includes(field) || (collect !== null && collect.field === field && (itemField === null || collect.fields.includes(itemField)));
}
