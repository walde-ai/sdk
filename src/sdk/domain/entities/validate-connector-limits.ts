import { WaldeConfigurationError } from '@/sdk/domain/errors';

import { canDeclaredLimitPass } from './can-limit-pass';
import type { WaldeConnectorClass } from './connector';
import {
  MAX_RUN_CONNECTOR_ENTRIES_BYTES,
  type ConnectorLimit,
  type ConnectorLimitValue,
  type LimitableType,
  doesLimitFit,
  isConnectorLimitForm,
  literalsOf,
} from './connector-limit-rules';
import { connectorToolLabelOf } from './connector-naming';
import type { ConnectorEntry } from './connector-use';
import { type DeclaredLimit, boundOperandsOf, declaredLimitViolation, isBoundName, isLiteralLimit } from './declared-limit-rules';
import { type SchemaValueChange, findValueChange, readParameterSchemas } from './schema-value-change';

/** The interface of a schema library that can also answer later. */
interface StandardSchema {
  readonly '~standard': { validate(value: unknown): StandardResult | Promise<StandardResult> };
}

interface StandardResult {
  readonly value?: unknown;
  readonly issues?: readonly unknown[];
}

export interface ConnectorLimitsInput {
  /** Who runs with the entries, such as `agent "support"`. */
  readonly user: string;
  /** The entries of an agent, or those that a step adds: a tool is never on both lists. */
  readonly entries: readonly ConnectorEntry[];
  readonly connectors: readonly { readonly name: string; readonly connectorClass: WaldeConnectorClass }[];
}

const NOUN_OF_TYPE: Readonly<Record<LimitableType, { readonly one: string; readonly many: string }>> = {
  string: { one: 'a string', many: 'an array of strings' },
  number: { one: 'a number', many: 'an array of numbers' },
  boolean: { one: 'a boolean', many: 'an array of booleans' },
};

/**
 * Refuses a limit that could not hold: on a parameter that the tool does not
 * have, whose type it does not fit, that no value can meet, or whose schema may
 * hand the handler another value than the platform checked. The platform repeats what needs no zod.
 */
export function validateConnectorLimits({ user, entries, connectors }: ConnectorLimitsInput): void {
  for (const entry of entries) {
    const { connector, tool, limits } = entry;
    if (limits.length === 0) {
      continue;
    }
    const label = connectorToolLabelOf(connector, tool);
    if (entries.some((other) => other.connector === connector && other.tool === tool && other.limits.length === 0)) {
      throw refusal(`The ${user} allows ${label} both with and without limits. The limits would have no effect.`, entry);
    }
    const declared = connectors.find(({ name }) => name === connector);
    if (declared === undefined) {
      throw refusal(`The limits of ${label} name no connector of the project.`, entry);
    }
    const parameters = readParameterSchemas(new declared.connectorClass().tools[tool].inputSchema);
    for (const limit of limits) {
      const problem = problemOf({ limit, parameters, label });
      if (problem !== null) {
        throw refusal(problem, entry);
      }
    }
  }
  assertEntriesSize(user, entries);
}

/** The platform stores the entries of a run in one item. */
export function assertEntriesSize(user: string, entries: readonly ConnectorEntry[]): void {
  const bytes = new TextEncoder().encode(JSON.stringify(entries)).length;
  if (bytes > MAX_RUN_CONNECTOR_ENTRIES_BYTES) {
    throw new WaldeConfigurationError(`The connector entries of the ${user} have ${Math.ceil(bytes / 1_024)} KB. A run takes at most 100.`, { bytes });
  }
}

function problemOf({ limit, parameters, label }: {
  readonly limit: DeclaredLimit;
  readonly parameters: ReturnType<typeof readParameterSchemas>;
  readonly label: string;
}): string | null {
  const { parameter, form } = limit;
  const changes = (cause: string): string => `The parameter "${parameter}" of ${label} cannot be limited, because ${cause === 'url'
    ? 'z.url() can change the text. Use z.string() with a refinement.'
    : `its schema changes the value (${cause}). Remove the change from the schema and do it in the handler.`}`;
  const isUnknown = `The parameter "${parameter}" of ${label} cannot be limited, because Walde does not know whether this schema keeps the value.`;
  if (parameters.kind !== 'object') {
    return parameters.kind === 'changed' ? changes(parameters.cause) : isUnknown;
  }
  if (!Object.prototype.hasOwnProperty.call(parameters.shape, parameter)) {
    return `${label} has no parameter "${parameter}" to limit.`;
  }
  const schema = findValueChange(parameters.shape[parameter]);
  if (schema.kind === 'changed') {
    return changes(schema.cause);
  }
  if (schema.kind === 'unknown') {
    return isUnknown;
  }
  if (schema.kind === 'unsupported') {
    return `The parameter "${parameter}" of ${label} cannot be limited. Only strings, numbers, booleans, and arrays of them can.`;
  }
  const { type, isArray } = schema;
  if (isConnectorLimitForm(form) && !doesLimitFit(form, type)) {
    return `The limit ${form} does not fit the parameter "${parameter}" of ${label}, which is ${NOUN_OF_TYPE[type][isArray ? 'many' : 'one']}.`;
  }
  const misnamed = boundOperandsOf(limit).find(({ name }) => !isBoundName(name));
  if (misnamed !== undefined) {
    return `"${misnamed.name}" is not the name of an input field. A bound value takes a field at the top level.`;
  }
  const violation = declaredLimitViolation(limit);
  if (violation !== null) {
    return `The limit ${form} on "${parameter}" of ${label} is not valid: ${violation}.`;
  }
  if (!canDeclaredLimitPass(limit, schema.known)) {
    return `The limit ${form} on "${parameter}" of ${label} can never pass: the parameter takes no such value.`;
  }
  return isLiteralLimit(limit) && (form === 'fixed' || form === 'oneOf') ? literalProblemOf({ limit, schema, label, changes }) : null;
}

/** A literal that the parameter refuses would refuse every call, and one that it changes would never reach the handler. */
function literalProblemOf({ limit, schema, label, changes }: {
  readonly limit: ConnectorLimit;
  readonly schema: Extract<SchemaValueChange, { kind: 'unchanged' }>;
  readonly label: string;
  readonly changes: (cause: string) => string;
}): string | null {
  for (const value of literalsOf(limit)) {
    const parsed = parseLiteral(schema.valueSchema as StandardSchema, value);
    if (parsed.kind === 'refused') {
      return `The limit ${limit.form} on "${limit.parameter}" of ${label} can never pass: ${JSON.stringify(value)} is not valid for the parameter.`;
    }
    if (parsed.kind === 'accepted' && parsed.value !== value) {
      return changes('check');
    }
  }
  return null;
}

function parseLiteral(schema: StandardSchema, value: ConnectorLimitValue): { readonly kind: 'accepted'; readonly value: unknown } | { readonly kind: 'refused' | 'unknown' } {
  const result = schema['~standard'].validate(value);
  if (result instanceof Promise) {
    // The answer of an asynchronous refinement can depend on anything, so it says nothing of a later call.
    result.catch(() => undefined);
    return { kind: 'unknown' };
  }
  return result.issues === undefined ? { kind: 'accepted', value: result.value } : { kind: 'refused' };
}

function refusal(message: string, { connector, tool }: ConnectorEntry): WaldeConfigurationError {
  return new WaldeConfigurationError(message, { connector, tool });
}
