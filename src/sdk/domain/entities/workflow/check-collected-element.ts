import { compareJsonSchemas } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import { describeJsonSchema, describeJsonSchemas } from '@/sdk/domain/entities/json-schema/describe-json-schema';
import { type JsonSchemaObjectShape, type JsonSchemaPart, branchesOf, shapeOf } from '@/sdk/domain/entities/json-schema/json-schema-part';

import type { StateField } from './state-field';
import type { WorkflowConditionPath } from './workflow-condition';

export interface CollectedElementToCheck {
  /** The key of the step. */
  readonly key: string;
  /** How a warning names the workflow. */
  readonly label: string;
  /** The list the step loops over. */
  readonly loopsOver: WorkflowConditionPath;
  /** The list that receives the results. */
  readonly target: StateField;
  readonly output: JsonSchemaObjectShape;
}

export type CollectedElement =
  | {
      readonly ok: true;
      /** The field of the state that holds the list. */
      readonly field: string;
      /** The fields of the output that an element has. */
      readonly fields: readonly string[];
      readonly warnings: readonly string[];
    }
  | { readonly ok: false; readonly problem: string };

/** The type of the items of a list that may be null, or null when the part is no such list. */
function itemsOfTarget(part: JsonSchemaPart): JsonSchemaPart | null {
  const shapes = branchesOf(part).map(shapeOf).filter((shape) => !(shape.kind === 'values' && shape.values.every((value) => value === null)));
  const [shape] = shapes;
  return shapes.length === 1 && shape.kind === 'array' ? shape.items : null;
}

/** The object an element becomes: the only one with declared fields among the types of the items, or null. */
function elementObject(items: JsonSchemaPart): JsonSchemaObjectShape | null {
  const objects = branchesOf(items).map(shapeOf).filter((shape) => shape.kind === 'object');
  return objects.length === 1 && objects[0].fields.size > 0 ? objects[0] : null;
}

/**
 * Checks the list a loop collects its results into, and says which fields of
 * the output an element has: those the items of the list declare. A list that
 * is absent or null is allowed, because the first element creates it.
 */
export function checkCollectedElement({ key, label, loopsOver, target: { path, part }, output }: CollectedElementToCheck): CollectedElement {
  const name = path.join('.');
  const items = path.length === 1 ? itemsOfTarget(part) : null;
  if (items === null) {
    return { ok: false, problem: `The step "${key}" collects into "${name}", which is not a list field at the top level of the state.` };
  }
  if (name === loopsOver.join('.')) {
    return { ok: false, problem: `The step "${key}" collects into "${name}", the list it loops over.` };
  }
  const itemKind = shapeOf(items).kind;
  if (itemKind === 'any' || itemKind === 'opaque') {
    const warning = `${label}: the type of the results that the step "${key}" collects into "${name}" could not be checked.`;
    return { ok: true, field: name, fields: [...output.fields.keys()], warnings: [warning] };
  }
  const element = elementObject(items);
  const { misfits, unchecked } = element === null
    ? { misfits: [`the items are ${describeJsonSchema(items)}`], unchecked: [] }
    : compareFields(element, output);
  if (element === null || misfits.length > 0) {
    return { ok: false, problem: `The step "${key}" collects results into "${name}", whose items do not accept them: ${misfits.join(', ')}.` };
  }
  return {
    ok: true,
    field: name,
    fields: [...element.fields.keys()].filter((field) => output.fields.has(field)),
    warnings: unchecked.map((field) => `${label}: the type of "${field}" that the step "${key}" collects into "${name}" could not be checked.`),
  };
}

/** What keeps the output from being an element, and the fields whose types nothing says enough of. */
function compareFields(element: JsonSchemaObjectShape, output: JsonSchemaObjectShape): { readonly misfits: readonly string[]; readonly unchecked: readonly string[] } {
  const misfits: string[] = [];
  const unchecked: string[] = [];
  for (const [field, declared] of element.fields) {
    const returned = output.fields.get(field);
    if (element.required.has(field) && !output.required.has(field)) {
      misfits.push(`"${field}" is missing or optional in the output`);
    } else if (returned !== undefined) {
      const compatibility = compareJsonSchemas(returned, declared);
      if (compatibility === 'incompatible') {
        const [asReturned, asDeclared] = describeJsonSchemas(returned, declared);
        misfits.push(`"${field}" is ${asReturned} instead of ${asDeclared}`);
      } else if (compatibility === 'unknown') {
        unchecked.push(field);
      }
    }
  }
  return { misfits, unchecked };
}
