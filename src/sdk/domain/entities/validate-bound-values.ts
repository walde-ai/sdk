import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { canDeclaredLimitPass, canHaveCharacters } from './can-limit-pass';
import type { WaldeConnectorClass } from './connector';
import { connectorToolLabelOf } from './connector-naming';
import type { ConnectorEntry } from './connector-use';
import { type BoundType, type BoundUse, type DeclaredLimit, boundUsesOf, describeBoundType, findTypeConflict, isLiteralLimit } from './declared-limit-rules';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import { type JsonSchemaPart, branchesOf, objectShapeOfDocument, resolvePart, shapeOf } from './json-schema/json-schema-part';
import { type KnownValues, type SchemaValueChange, findValueChange, readParameterSchemas } from './schema-value-change';

/** The step whose input holds the values. */
export interface BoundValuesStep {
  readonly name: string;
  readonly inputSchema: unknown;
  /** The input side of `inputSchema`: what the workflow's state holds, before the schema parses it. */
  readonly inputJsonSchema: JsonSchemaDocument;
}

export interface BoundValuesInput {
  /** Who runs with the entries, such as `agent "support"`. */
  readonly user: string;
  /** Every entry of a run, as `resolveRunConnectors` answers them. */
  readonly entries: readonly ConnectorEntry[];
  /** The connectors of the project. Undefined from an older CLI, whose projects have no entries. */
  readonly connectors: readonly { readonly name: string; readonly connectorClass: WaldeConnectorClass }[] | undefined;
  /** Null for an agent by itself, whose runs have no input to compare with. */
  readonly step: BoundValuesStep | null;
}

/** A bound value with the limit that uses it. */
interface PlacedUse extends BoundUse {
  /** Such as `stripe.refundPayment`. */
  readonly label: string;
  readonly limit: DeclaredLimit;
}

/**
 * Refuses a bound value that a run could not have, or whose value could be
 * another one than the agent reads. The platform takes a value from the
 * input of the step as the state holds it, because it cannot run the step's
 * schema before the agent starts. The field must therefore always be there,
 * and its schema must keep the value.
 */
export function validateBoundValues({ user, entries, connectors, step }: BoundValuesInput): void {
  const uses = entries.flatMap((entry) => usesOf(entry, connectors));
  const conflict = findTypeConflict(uses);
  if (conflict !== null) {
    const [one, other] = conflict.types.map(describeBoundType);
    throw new WaldeConfigurationError(`The bound value "${conflict.name}" is ${one} in one limit of the ${user} and ${other} in another.`, { name: conflict.name });
  }
  if (step === null) {
    return;
  }
  for (const use of uses) {
    const problem = fieldProblemOf(use, step);
    if (problem !== null) {
      throw new WaldeConfigurationError(problem, { step: step.name, name: use.name });
    }
  }
}

function usesOf({ connector, tool, limits }: ConnectorEntry, connectors: BoundValuesInput['connectors']): readonly PlacedUse[] {
  const bound = limits.filter((limit) => !isLiteralLimit(limit));
  if (bound.length === 0) {
    return [];
  }
  const label = connectorToolLabelOf(connector, tool);
  const declared = connectors?.find(({ name }) => name === connector);
  const parameters = declared === undefined ? null : readParameterSchemas(new declared.connectorClass().tools[tool].inputSchema);
  return bound.flatMap((limit) => {
    const { parameter } = limit;
    const schema = parameters?.kind === 'object' ? findValueChange(parameters.shape[parameter]) : null;
    if (schema?.kind !== 'unchanged') {
      throw new Error(`The limit on "${parameter}" of ${label} passed the checks of a limit without a type.`);
    }
    return boundUsesOf(limit, schema.type).map((use) => ({ ...use, label, limit }));
  });
}

function fieldProblemOf(use: PlacedUse, step: BoundValuesStep): string | null {
  const { name, label, limit } = use;
  const { parameter, form } = limit;
  const input = objectShapeOfDocument(step.inputJsonSchema);
  const field = input?.fields.get(name);
  if (input === null || field === undefined) {
    return `The step "${step.name}" has no input field "${name}", which the limit on "${parameter}" of ${label} needs.`;
  }
  const subject = `The input field "${name}" of the step "${step.name}"`;
  if (!input.required.has(name) || admitsNull(field)) {
    return `${subject} must be required, without a default, and not null, because a limit of ${label} takes its value.`;
  }
  const schema = schemaOfField(step.inputSchema, name);
  if (schema.kind === 'changed') {
    return `${subject} cannot bound a limit of ${label}, because its schema changes the value (${schema.cause}).`;
  }
  if (schema.kind === 'unknown') {
    return `${subject} cannot bound a limit of ${label}, because Walde does not know whether its schema keeps the value.`;
  }
  const needs = `The limit ${form} on "${parameter}" of ${label} needs ${describeBoundType(use)}.`;
  if (schema.kind === 'unsupported' || (schema.isArray && hasNullElement(field))) {
    return `${subject} is not a string, a number, a boolean, or a list of one of them. ${needs}`;
  }
  const type: BoundType = { type: schema.type, isList: schema.isArray };
  if (type.type !== use.type || type.isList !== use.isList) {
    return `${subject} is ${describeBoundType(type)}. ${needs}`;
  }
  return canFill(limit, schema.known, field) ? null : `${subject} has no value that the limit ${form} on "${parameter}" of ${label} could take.`;
}

/**
 * Whether the field has a value that the platform could put into the limit, as
 * far as that is simple to see. Two bound ends of a range are not compared.
 */
function canFill(limit: DeclaredLimit, known: KnownValues, field: JsonSchemaPart): boolean {
  switch (limit.form) {
    case 'range':
      return canDeclaredLimitPass(limit, known);
    case 'prefix':
      return canHaveCharacters(known);
    case 'oneOf':
      // A list of more than 100 can still have 100 different values.
      return (resolvePart(field)?.schema as { readonly maxItems?: unknown } | undefined)?.maxItems !== 0;
    default:
      return true;
  }
}

/** What the step's schema does to one field, or what the object around it does to all of them. */
function schemaOfField(inputSchema: unknown, name: string): SchemaValueChange {
  const fields = readParameterSchemas(inputSchema);
  return fields.kind === 'object' ? findValueChange(fields.shape[name]) : fields;
}

function admitsNull(part: JsonSchemaPart): boolean {
  return branchesOf(part).some((branch) => {
    const shape = shapeOf(branch);
    return shape.kind === 'values' && shape.values.includes(null);
  });
}

function hasNullElement(part: JsonSchemaPart): boolean {
  const shape = shapeOf(part);
  return shape.kind === 'array' && admitsNull(shape.items);
}
