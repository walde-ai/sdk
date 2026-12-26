import type { JsonSchemaDocument } from './export-json-schema';

/** A schema inside a document, which its references are resolved in. */
export interface JsonSchemaPart {
  readonly document: JsonSchemaDocument;
  readonly schema: unknown;
}

/**
 * What a schema accepts, without its limits on values: `minLength`,
 * `pattern`, `format`, `minimum` and their kind are not read.
 */
export type JsonSchemaShape =
  /** Accepts everything. */
  | { readonly kind: 'any' }
  /** `allOf`, `not`, a broken reference, or a keyword nothing here reads. */
  | { readonly kind: 'opaque' }
  | { readonly kind: 'union'; readonly branches: readonly JsonSchemaPart[] }
  /** The values of a `const`, an `enum`, or `null`. */
  | { readonly kind: 'values'; readonly values: readonly unknown[] }
  | { readonly kind: 'string' }
  | { readonly kind: 'number' }
  | { readonly kind: 'boolean' }
  | { readonly kind: 'array'; readonly items: JsonSchemaPart }
  | JsonSchemaTupleShape
  | JsonSchemaObjectShape;

export interface JsonSchemaTupleShape {
  readonly kind: 'tuple';
  readonly positions: readonly JsonSchemaPart[];
  /** How many of the positions are always there. */
  readonly requiredCount: number;
  /** What follows the positions, or null when nothing does. */
  readonly rest: JsonSchemaPart | null;
}

export interface JsonSchemaObjectShape {
  readonly kind: 'object';
  readonly fields: ReadonlyMap<string, JsonSchemaPart>;
  readonly required: ReadonlySet<string>;
  /** Whether fields beside `fields` are refused, left unsaid, or of a declared type. */
  readonly others: 'refused' | 'unsaid' | JsonSchemaPart;
}

type JsonSchemaRecord = Readonly<Record<string, unknown>>;

/** The keywords that restrict a value although the schema names no `type`. */
const KEYWORDS_NOT_READ: readonly string[] = Object.freeze([
  'properties', 'patternProperties', 'additionalProperties', 'required', 'dependentSchemas', 'dependentRequired',
  'items', 'prefixItems', 'contains', 'if', 'not', 'allOf', '$dynamicRef',
]);

const ANY: JsonSchemaShape = Object.freeze({ kind: 'any' });
const OPAQUE: JsonSchemaShape = Object.freeze({ kind: 'opaque' });

function isRecord(value: unknown): value is JsonSchemaRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** A whole document as a part of itself. */
export function documentPart(document: JsonSchemaDocument): JsonSchemaPart {
  return { document, schema: document };
}

/** The value a pointer such as `/$defs/order` leads to inside a document; undefined when it leads nowhere. */
function followPointer(document: JsonSchemaDocument, pointer: string): unknown {
  const names = pointer.split('/').slice(1).map((name) => name.replace(/~1/g, '/').replace(/~0/g, '~'));
  return names.reduce<unknown>(
    (value, name) => (typeof value === 'object' && value !== null && Object.hasOwn(value, name) ? (value as JsonSchemaRecord)[name] : undefined),
    document,
  );
}

/** The pointer of a reference. Libraries write a name with a `%` of its own as it is, which no decoder accepts. */
function pointerOf(reference: string): string {
  const pointer = reference.slice(1);
  try {
    return decodeURIComponent(pointer);
  } catch {
    return pointer;
  }
}

/** The part behind the references of a schema, or null when they lead nowhere or in a circle. */
export function resolvePart(part: JsonSchemaPart): JsonSchemaPart | null {
  const seen = new Set<unknown>();
  let schema = part.schema;
  while (isRecord(schema) && typeof schema.$ref === 'string') {
    if (seen.has(schema) || !schema.$ref.startsWith('#')) {
      return null;
    }
    seen.add(schema);
    schema = followPointer(part.document, pointerOf(schema.$ref));
  }
  return schema === undefined ? null : { document: part.document, schema };
}

/**
 * Whether a part says which value stands for an absent one: by a `default` of
 * its own, of a schema it refers to, or of the sole branch beside null.
 */
export function hasDefault(part: JsonSchemaPart): boolean {
  const { document } = part;
  const seen = new Set<unknown>();
  let schema: unknown = part.schema;
  while (isRecord(schema) && !seen.has(schema)) {
    if (Object.hasOwn(schema, 'default')) {
      return true;
    }
    seen.add(schema);
    schema = typeof schema.$ref === 'string' ? followPointer(document, pointerOf(schema.$ref)) : soleBranchOf({ document, schema })?.schema;
  }
  return false;
}

/** The names a record's keys are limited to, or null when they are not. */
function keyNamesOf(schema: JsonSchemaRecord): readonly string[] | null {
  const names = isRecord(schema.propertyNames) ? schema.propertyNames.enum : undefined;
  return Array.isArray(names) && names.every((name) => typeof name === 'string') ? names : null;
}

function objectShapeOf(schema: JsonSchemaRecord, document: JsonSchemaDocument): JsonSchemaObjectShape {
  const partOf = (inner: unknown): JsonSchemaPart => ({ document, schema: inner });
  const required = new Set(Array.isArray(schema.required) ? schema.required.filter((name): name is string => typeof name === 'string') : []);
  const others = schema.additionalProperties;
  const keyNames = keyNamesOf(schema);
  if (keyNames !== null && isRecord(others)) {
    // A record of known names is an object with a field for each of them.
    return { kind: 'object', fields: new Map(keyNames.map((name) => [name, partOf(others)])), required, others: 'refused' };
  }
  const fields = new Map(Object.entries(isRecord(schema.properties) ? schema.properties : {}).map(([name, inner]) => [name, partOf(inner)]));
  if (others === undefined) {
    return { kind: 'object', fields, required, others: 'unsaid' };
  }
  return { kind: 'object', fields, required, others: others === false ? 'refused' : partOf(others) };
}

function arrayShapeOf(schema: JsonSchemaRecord, document: JsonSchemaDocument): JsonSchemaShape {
  const partOf = (inner: unknown): JsonSchemaPart => ({ document, schema: inner });
  if (!Array.isArray(schema.prefixItems)) {
    return { kind: 'array', items: partOf(schema.items === undefined ? {} : schema.items) };
  }
  const positions = schema.prefixItems.map(partOf);
  return {
    kind: 'tuple',
    positions,
    requiredCount: typeof schema.minItems === 'number' ? Math.min(schema.minItems, positions.length) : positions.length,
    rest: schema.items === undefined || schema.items === false ? null : partOf(schema.items),
  };
}

function typedShapeOf(type: unknown, schema: JsonSchemaRecord, document: JsonSchemaDocument): JsonSchemaShape {
  switch (type) {
    case 'string':
    case 'boolean':
      return { kind: type };
    case 'number':
    case 'integer':
      return { kind: 'number' };
    case 'null':
      return { kind: 'values', values: [null] };
    case 'array':
      return arrayShapeOf(schema, document);
    case 'object':
      return objectShapeOf(schema, document);
    default:
      return OPAQUE;
  }
}

/** What a part accepts, with its references resolved. */
export function shapeOf(part: JsonSchemaPart): JsonSchemaShape {
  const resolved = resolvePart(part);
  if (resolved === null) {
    return OPAQUE;
  }
  const { document, schema } = resolved;
  if (schema === true) {
    return ANY;
  }
  if (!isRecord(schema) || schema.allOf !== undefined || schema.not !== undefined) {
    return OPAQUE;
  }
  const branches = schema.anyOf ?? schema.oneOf;
  if (Array.isArray(branches)) {
    return { kind: 'union', branches: branches.map((branch) => ({ document, schema: branch })) };
  }
  if (Object.hasOwn(schema, 'const')) {
    return { kind: 'values', values: [schema.const] };
  }
  if (Array.isArray(schema.enum)) {
    return { kind: 'values', values: schema.enum };
  }
  if (Array.isArray(schema.type)) {
    return { kind: 'union', branches: schema.type.map((type) => ({ document, schema: { ...schema, type } })) };
  }
  if (schema.type !== undefined) {
    return typedShapeOf(schema.type, schema, document);
  }
  return KEYWORDS_NOT_READ.some((keyword) => schema[keyword] !== undefined) ? OPAQUE : ANY;
}

/** The branch of a union that every value except null means. Null when there are several, or no union. */
export function soleBranchOf(part: JsonSchemaPart): JsonSchemaPart | null {
  const shape = shapeOf(part);
  const branches = shape.kind === 'union' ? shape.branches.filter((branch) => !acceptsOnlyNull(branch)) : [];
  return branches.length === 1 ? branches[0] : null;
}

function acceptsOnlyNull(part: JsonSchemaPart): boolean {
  const shape = shapeOf(part);
  return shape.kind === 'values' && shape.values.every((value) => value === null);
}

function collectBranches(part: JsonSchemaPart, seen: Set<unknown>): readonly JsonSchemaPart[] {
  const resolved = resolvePart(part);
  if (resolved === null) {
    return [part];
  }
  if (seen.has(resolved.schema)) {
    return [];
  }
  seen.add(resolved.schema);
  const shape = shapeOf(resolved);
  return shape.kind === 'union' ? shape.branches.flatMap((branch) => collectBranches(branch, seen)) : [resolved];
}

/**
 * The types a part is a union of, each once and none of them a union, however
 * deep the unions are inside each other. A part that is no union is its own
 * only branch.
 */
export function branchesOf(part: JsonSchemaPart): readonly JsonSchemaPart[] {
  return collectBranches(part, new Set());
}

/**
 * The fields of a schema that is one object with fields declared by name, as
 * `z.object({...})` exports; null for every other schema, a record included.
 */
export function objectShapeOfDocument(document: JsonSchemaDocument): JsonSchemaObjectShape | null {
  const resolved = resolvePart(documentPart(document));
  if (resolved === null || !isRecord(resolved.schema) || !isRecord(resolved.schema.properties)) {
    return null;
  }
  const shape = shapeOf(resolved);
  return shape.kind === 'object' ? shape : null;
}

/** Whether a part accepts everything somewhere: itself, or a field, item or branch at any depth. */
export function hasOpenPart(part: JsonSchemaPart, seen: Set<unknown> = new Set()): boolean {
  const resolved = resolvePart(part);
  if (resolved === null || seen.has(resolved.schema)) {
    return false;
  }
  seen.add(resolved.schema);
  const shape = shapeOf(resolved);
  const isOpen = (inner: JsonSchemaPart): boolean => hasOpenPart(inner, seen);
  switch (shape.kind) {
    case 'any':
      return true;
    case 'opaque':
    case 'values':
    case 'string':
    case 'number':
    case 'boolean':
      return false;
    case 'union':
      return shape.branches.some(isOpen);
    case 'array':
      return isOpen(shape.items);
    case 'tuple':
      return shape.positions.some(isOpen) || (shape.rest !== null && isOpen(shape.rest));
    case 'object':
      return [...shape.fields.values()].some(isOpen) || (typeof shape.others === 'object' && isOpen(shape.others));
  }
}
