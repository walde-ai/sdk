import { compareJsonSchemas } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import { describeJsonSchema, describeJsonSchemas } from '@/sdk/domain/entities/json-schema/describe-json-schema';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { type JsonSchemaObjectShape, type JsonSchemaPart, branchesOf, documentPart, hasOpenPart, shapeOf } from '@/sdk/domain/entities/json-schema/json-schema-part';

import { type StateField, optionalPart } from './state-field';
import type { WorkflowConditionPath } from './workflow-condition';

export interface LoopListToCheck {
  /** The key of the step. */
  readonly key: string;
  readonly stateSchema: JsonSchemaDocument;
  readonly list: StateField;
}

export type LoopList =
  | { readonly ok: true; readonly items: JsonSchemaPart }
  | { readonly ok: false; readonly problem: string };

export interface LoopInputsToResolve {
  /** The key of the step. */
  readonly key: string;
  /** How a warning names the workflow. */
  readonly label: string;
  readonly path: WorkflowConditionPath;
  readonly items: JsonSchemaPart;
  readonly state: JsonSchemaObjectShape;
  readonly input: JsonSchemaObjectShape;
  /** Whether every part of the input schema could be exported. */
  readonly isInputComplete: boolean;
}

/** An input field whose value comes from the item. */
export interface LoopItemRead {
  readonly field: string;
  readonly required: boolean;
  readonly source: 'item-field' | 'item';
}

export interface LoopInputs {
  readonly problems: readonly string[];
  readonly warnings: readonly string[];
  readonly reads: readonly LoopItemRead[];
  /** The fields left for the state, which are checked as those of a step that runs once. */
  readonly fromState: JsonSchemaObjectShape;
}

/** The input field that receives the whole item, unless the items have a field of that name. */
const WHOLE_ITEM = 'item';

/**
 * Checks what a loop runs over. The engine reads the list at every item, so
 * it must be there and be a list, whatever the state holds: a type that
 * allows null, a tuple and an unknown type are none.
 */
export function checkLoopList({ key, stateSchema, list: { path, part } }: LoopListToCheck): LoopList {
  const shape = shapeOf(part);
  const subject = `The step "${key}" loops over "${path.join('.')}"`;
  if (shape.kind !== 'array') {
    return { ok: false, problem: `${subject}, which is ${describeJsonSchema(part)}; forEach needs a list.` };
  }
  const optional = optionalPart(documentPart(stateSchema), path);
  return optional === null ? { ok: true, items: shape.items } : { ok: false, problem: `${subject}, and "${optional}" is optional there.` };
}

/** The object that every item is, or null: a union of several types has no fields to name. */
function itemObject(items: JsonSchemaPart): JsonSchemaObjectShape | null {
  const branches = branchesOf(items);
  const shape = branches.length === 1 ? shapeOf(branches[0]) : null;
  return shape !== null && shape.kind === 'object' ? shape : null;
}

/**
 * Chooses where each input field of a loop's task gets its value: from the
 * field of the item with its name, from the whole item when it is called
 * `item`, and otherwise from the state. The choice follows from the schemas
 * alone, so an item that lacks an optional field never receives it from the
 * state.
 */
export function resolveLoopInputs({ key, label, path, items, state, input, isInputComplete }: LoopInputsToResolve): LoopInputs {
  const list = path.join('.');
  const itemShape = itemObject(items);
  const problems: string[] = [];
  const warnings: string[] = [];
  const reads: LoopItemRead[] = [];
  const left = new Map<string, JsonSchemaPart>();
  const compare = (field: string, declared: JsonSchemaPart, part: JsonSchemaPart, refusal: (asRead: string, asDeclared: string) => string): void => {
    const compatibility = compareJsonSchemas(declared, part);
    if (compatibility === 'incompatible') {
      problems.push(refusal(...describeJsonSchemas(part, declared)));
    } else if (compatibility === 'unknown' || (!isInputComplete && hasOpenPart(part))) {
      warnings.push(`${label}: the type of "${field}" read by the step "${key}" could not be checked.`);
    }
  };
  for (const [field, part] of input.fields) {
    const required = input.required.has(field);
    const declared = itemShape?.fields.get(field);
    if (itemShape !== null && declared !== undefined) {
      reads.push({ field, required, source: 'item-field' });
      if (required && !itemShape.required.has(field)) {
        problems.push(`The step "${key}" needs "${field}", which is optional in the items of "${list}".`);
      }
      compare(field, declared, part, (asRead, asDeclared) => `The step "${key}" reads "${field}" of each item as ${asRead}; the items of "${list}" declare it as ${asDeclared}.`);
    } else if (field === WHOLE_ITEM) {
      reads.push({ field, required, source: 'item' });
      compare(field, items, part, (asRead, asDeclared) => `The step "${key}" reads each item of "${list}" as ${asRead}; the list holds ${asDeclared}.`);
    } else if (required && !state.fields.has(field)) {
      problems.push(`The step "${key}" reads "${field}", which neither the items of "${list}" nor the state declare.`);
    } else {
      left.set(field, part);
    }
  }
  if (reads.length === 0) {
    warnings.push(`${label}: the step "${key}" loops over "${list}" but reads nothing of an item. Name an input field "${WHOLE_ITEM}" or after a field of the item.`);
  }
  return { problems, warnings, reads, fromState: { ...input, fields: left } };
}
