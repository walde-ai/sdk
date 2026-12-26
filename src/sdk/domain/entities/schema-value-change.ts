import type { LimitableType } from './connector-limit-rules';

/** What the function reads of a zod definition. Everything is checked, because another version of zod may have other members. */
export interface SchemaDefinition {
  readonly type?: unknown;
  readonly coerce?: unknown;
  readonly check?: unknown;
  readonly format?: unknown;
  readonly fn?: unknown;
  readonly normalize?: unknown;
  readonly checks?: unknown;
  readonly in?: unknown;
  readonly out?: unknown;
  readonly innerType?: unknown;
  readonly element?: unknown;
  readonly entries?: unknown;
  readonly values?: unknown;
  readonly shape?: unknown;
  readonly value?: unknown;
  readonly inclusive?: unknown;
  readonly minimum?: unknown;
  readonly maximum?: unknown;
  readonly length?: unknown;
  readonly prefix?: unknown;
}

/** What is known of the values that a schema takes. A refinement can take fewer. */
export interface KnownValues {
  /** All of them, for an enum or a literal; otherwise null. */
  readonly listed: readonly unknown[] | null;
  /** The definitions of the schema and of its checks. */
  readonly checks: readonly SchemaDefinition[];
}

/** Why nobody can say that a schema hands on the value it got. */
type Obstacle =
  /** It may answer another one. `cause` is zod's name for the change. */
  | { readonly kind: 'changed'; readonly cause: string }
  /** It has a part that this release does not know. */
  | { readonly kind: 'unknown' };

/** What a limit has to know of a parameter's schema. */
export type SchemaValueChange =
  | {
    readonly kind: 'unchanged';
    readonly type: LimitableType;
    readonly isArray: boolean;
    /** The schema that a literal of a limit must pass: the parameter's own, or that of an array's elements. */
    readonly valueSchema: unknown;
    readonly known: KnownValues;
  }
  | Obstacle
  /** An object, a union, or another type that no form fits. */
  | { readonly kind: 'unsupported' };

/** The schemas that hold another one and pass every value on that is there. */
const TRANSPARENT_WRAPPERS: readonly unknown[] = ['optional', 'nonoptional', 'nullable', 'readonly', 'default', 'prefault'];

/** The definitions whose purpose is to answer another value. */
const CHANGING_TYPES: readonly unknown[] = ['transform', 'pipe', 'catch'];

/** The other types that this release knows, which no form fits. */
const UNSUPPORTED_TYPES: readonly unknown[] = [
  'object', 'union', 'intersection', 'tuple', 'record', 'map', 'set', 'date', 'bigint', 'symbol', 'null', 'undefined', 'void', 'nan', 'never', 'any', 'unknown', 'custom', 'file', 'promise',
];

/** The checks that only accept or refuse. `custom` is a refinement, which could assign a value: the task compares the values too. */
const HARMLESS_CHECKS: readonly unknown[] = [
  'min_length', 'max_length', 'length_equals', 'greater_than', 'less_than', 'multiple_of', 'number_format', 'custom', 'describe', 'meta',
];

/** The formats of a text that only accept or refuse. `url` is not one: it cuts white space also without `normalize`. */
const HARMLESS_FORMATS: readonly unknown[] = [
  'regex', 'lowercase', 'uppercase', 'includes', 'starts_with', 'ends_with',
  'email', 'uuid', 'guid', 'nanoid', 'cuid', 'cuid2', 'ulid', 'xid', 'ksuid', 'emoji', 'e164', 'jwt', 'base64', 'base64url',
  'iban', 'credit_card',
  'datetime', 'date', 'time', 'duration', 'ipv4', 'ipv6', 'mac', 'cidrv4', 'cidrv6',
];

const UNSUPPORTED: SchemaValueChange = { kind: 'unsupported' };
const UNKNOWN: Obstacle = { kind: 'unknown' };

/**
 * Whether a parameter's schema hands on exactly the value it got. The JSON
 * Schema of the push does not show a change, so this reads the definition of
 * zod, and accepts only what it knows: a definition that a later version adds
 * is `unknown`.
 */
export function findValueChange(schema: unknown): SchemaValueChange {
  return read(schema, schema);
}

function read(schema: unknown, valueSchema: unknown): SchemaValueChange {
  const definition = definitionOf(schema);
  if (definition === null) {
    return UNKNOWN;
  }
  const { type } = definition;
  if (CHANGING_TYPES.includes(type)) {
    // `.transform()` is a pipe whose one side is the transform.
    const isTransform = [definition.in, definition.out].some((side) => definitionOf(side)?.type === 'transform');
    return { kind: 'changed', cause: isTransform ? 'transform' : String(type) };
  }
  const obstacle = ownObstacleOf(definition);
  if (obstacle !== null) {
    return obstacle;
  }
  if (TRANSPARENT_WRAPPERS.includes(type)) {
    return read(definition.innerType, valueSchema);
  }
  switch (type) {
    case 'string':
    case 'number':
    case 'boolean':
      return { kind: 'unchanged', type, isArray: false, valueSchema, known: { listed: null, checks: checksOf(definition) } };
    case 'enum':
      return ofValues(valuesOfEnum(recordOf(definition.entries)), valueSchema);
    case 'literal':
      return ofValues(Array.isArray(definition.values) ? definition.values : [], valueSchema);
    case 'array': {
      const element = read(definition.element, definition.element);
      return element.kind === 'unchanged' && element.isArray ? UNSUPPORTED : element.kind === 'unchanged' ? { ...element, isArray: true } : element;
    }
    default:
      return UNSUPPORTED_TYPES.includes(type) ? UNSUPPORTED : UNKNOWN;
  }
}

/** The parameters of a tool's `inputSchema`, or what the schema around them does. */
export function readParameterSchemas(inputSchema: unknown): { readonly kind: 'object'; readonly shape: Readonly<Record<string, unknown>> } | Obstacle {
  const definition = definitionOf(inputSchema);
  if (definition === null) {
    return UNKNOWN;
  }
  if (CHANGING_TYPES.includes(definition.type)) {
    return { kind: 'changed', cause: String(definition.type) };
  }
  const obstacle = ownObstacleOf(definition);
  if (obstacle !== null) {
    return obstacle;
  }
  switch (definition.type) {
    case 'object':
      return { kind: 'object', shape: recordOf(definition.shape) };
    case 'readonly':
      return readParameterSchemas(definition.innerType);
    default:
      return UNKNOWN;
  }
}

/** What a definition does to the value by itself or in one of its checks. */
function ownObstacleOf(definition: SchemaDefinition): Obstacle | null {
  if (definition.coerce !== undefined && definition.coerce !== false) {
    return { kind: 'changed', cause: 'coerce' };
  }
  if (definition.checks !== undefined && !(Array.isArray(definition.checks) && definition.checks.every((check) => definitionOf(check) !== null))) {
    return UNKNOWN;
  }
  for (const check of checksOf(definition)) {
    const obstacle = obstacleOfCheck(check);
    if (obstacle !== null) {
      return obstacle;
    }
  }
  return null;
}

/** The checks of a definition. A format such as `z.email()` is a definition and a check at once. */
function checksOf(definition: SchemaDefinition): readonly SchemaDefinition[] {
  const added = Array.isArray(definition.checks) ? definition.checks.map(definitionOf).filter((check) => check !== null) : [];
  return definition.check === undefined ? added : [definition, ...added];
}

function obstacleOfCheck({ check, format, normalize, fn }: SchemaDefinition): Obstacle | null {
  if (check === 'overwrite') {
    return { kind: 'changed', cause: check };
  }
  if (check !== 'string_format') {
    return HARMLESS_CHECKS.includes(check) ? null : UNKNOWN;
  }
  if (format === 'url') {
    return { kind: 'changed', cause: format };
  }
  if (normalize !== undefined && normalize !== false) {
    return { kind: 'changed', cause: 'normalize' };
  }
  // A format with a function of its own, such as `z.hex()`, can only test.
  return HARMLESS_FORMATS.includes(format) || typeof fn === 'function' ? null : UNKNOWN;
}

/** Without the reverse keys that TypeScript gives an enum of numbers, as zod reads it. */
function valuesOfEnum(entries: Readonly<Record<string, unknown>>): readonly unknown[] {
  const numbers = Object.values(entries).filter((value) => typeof value === 'number');
  return Object.entries(entries).filter(([key]) => !numbers.includes(Number(key))).map(([, value]) => value);
}

/** The values of an enum or a literal, which a form fits when they have one type. */
function ofValues(values: readonly unknown[], valueSchema: unknown): SchemaValueChange {
  const [type, ...others] = [...new Set(values.map((value) => typeof value))];
  return others.length === 0 && (type === 'string' || type === 'number' || type === 'boolean')
    ? { kind: 'unchanged', type, isArray: false, valueSchema, known: { listed: values, checks: [] } }
    : UNSUPPORTED;
}

/** The definition of a schema or of a check. */
function definitionOf(value: unknown): SchemaDefinition | null {
  const definition = (value as { readonly _zod?: { readonly def?: unknown } } | null | undefined)?._zod?.def;
  return typeof definition === 'object' && definition !== null ? definition : null;
}

function recordOf(value: unknown): Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null ? value as Readonly<Record<string, unknown>> : {};
}
