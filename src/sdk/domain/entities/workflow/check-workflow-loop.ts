import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import type { JsonSchemaObjectShape, JsonSchemaPart } from '@/sdk/domain/entities/json-schema/json-schema-part';

import { type CollectedElement, checkCollectedElement } from './check-collected-element';
import type { CompiledWorkflowCollection, CompiledWorkflowLoop } from './compiled-workflow';
import { type LoopInputs, type LoopList, checkLoopList, resolveLoopInputs } from './resolve-loop-inputs';
import { workflowConditionProblem } from './workflow-condition-problem';
import type { WorkflowCollectSource, WorkflowFieldSource, WorkflowLoopSource } from './workflow-source';
import { stateFieldAt } from './workflow-state-recorder';

export interface WorkflowLoopToCheck {
  /** The key of the step. */
  readonly key: string;
  /** How a warning names the workflow. */
  readonly label: string;
  readonly loop: WorkflowLoopSource;
  readonly stateSchema: JsonSchemaDocument;
  readonly state: JsonSchemaObjectShape;
  /** Null for a task that reads nothing. */
  readonly input: { readonly shape: JsonSchemaObjectShape; readonly isComplete: boolean } | null;
  readonly output: JsonSchemaObjectShape;
}

export interface WorkflowLoopReport {
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
  /** The fields that the task gets from an item. */
  readonly itemReads: LoopInputs['reads'];
  /** The input fields left for the state, or null when nothing can be said of them, because the list is refused. */
  readonly fromState: JsonSchemaObjectShape | null;
  /** The loop of the definition, or null when it has a problem. */
  readonly forEach: CompiledWorkflowLoop | null;
}

type Checked<T> = { readonly ok: true; readonly value: T; readonly warnings: readonly string[] } | { readonly ok: false; readonly problems: readonly string[] };

const NO_FIELDS: JsonSchemaObjectShape = Object.freeze({ kind: 'object', fields: new Map<string, JsonSchemaPart>(), required: new Set<string>(), others: 'refused' });

function noFieldReturned(key: string, callback: 'forEach' | 'collectInto'): string {
  return `The step "${key}" has a ${callback} that does not return a field of the state; return the list itself, such as s.items.`;
}

function checkList(list: WorkflowFieldSource, { key, stateSchema }: WorkflowLoopToCheck): LoopList {
  switch (list.kind) {
    case 'refused':
      return { ok: false, problem: noFieldReturned(key, 'forEach') };
    case 'undeclared':
      return { ok: false, problem: `The step "${key}" loops over "${list.path.join('.')}", which the state does not declare.` };
    case 'field':
      return checkLoopList({ key, stateSchema, list: stateFieldAt(stateSchema, list.path) });
  }
}

function checkTarget(target: WorkflowFieldSource, { key, label, loop, stateSchema, output }: WorkflowLoopToCheck): CollectedElement {
  switch (target.kind) {
    case 'refused':
      return { ok: false, problem: noFieldReturned(key, 'collectInto') };
    case 'undeclared':
      return { ok: false, problem: `The step "${key}" collects into "${target.path.join('.')}", which is not a list field at the top level of the state.` };
    case 'field': {
      const loopsOver = loop.list.kind === 'refused' ? [] : loop.list.path;
      return checkCollectedElement({ key, label, loopsOver, target: stateFieldAt(stateSchema, target.path), output });
    }
  }
}

function checkCollection({ list, when }: WorkflowCollectSource, loop: WorkflowLoopToCheck): Checked<CompiledWorkflowCollection> {
  const element = checkTarget(list, loop);
  const subject = { condition: `The collectInto filter of the step "${loop.key}"`, declaredBy: 'the output' } as const;
  const filterProblems = when.kind === 'recorded' ? [] : when.findings.map((finding) => workflowConditionProblem(subject, finding));
  if (!element.ok || when.kind === 'refused') {
    return { ok: false, problems: [...(element.ok ? [] : [element.problem]), ...filterProblems] };
  }
  return { ok: true, value: { field: element.field, fields: element.fields, when: when.node }, warnings: element.warnings };
}

/**
 * Checks what `forEach` and `collectInto` of one step were given, and answers
 * the loop as the definition holds it. The input fields that no item gives
 * are the caller's to check, as those of a step that runs once.
 */
export function checkWorkflowLoop(toCheck: WorkflowLoopToCheck): WorkflowLoopReport {
  const { key, label, loop, state, input } = toCheck;
  const list = checkList(loop.list, toCheck);
  const collection: Checked<CompiledWorkflowCollection | null> = loop.collect === null ? { ok: true, value: null, warnings: [] } : checkCollection(loop.collect, toCheck);
  const collectionProblems = collection.ok ? [] : collection.problems;
  if (!list.ok || loop.list.kind !== 'field') {
    return { problems: [...(list.ok ? [] : [list.problem]), ...collectionProblems], warnings: [], itemReads: [], fromState: null, forEach: null };
  }
  const { path } = loop.list;
  const inputs = resolveLoopInputs({ key, label, path, items: list.items, state, input: input?.shape ?? NO_FIELDS, isInputComplete: input?.isComplete ?? true });
  return {
    problems: [...inputs.problems, ...collectionProblems],
    warnings: [...inputs.warnings, ...(collection.ok ? collection.warnings : [])],
    itemReads: inputs.reads,
    fromState: inputs.fromState,
    forEach: collection.ok ? { path, collect: collection.value } : null,
  };
}
