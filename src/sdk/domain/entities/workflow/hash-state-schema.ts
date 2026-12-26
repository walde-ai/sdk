import type { JsonSchemaDocument } from '../json-schema/export-json-schema';
import { canonicalJson } from '../ledger/entry-payload-hash';
import { sha256Hex } from '../sha256-hex';

/*
 * A copy of `packages/workflows/src/domain/entities/version/hash-state-schema.ts`,
 * because the push sends the hash of every version class and the platform
 * computes that of the first one again. The parity test in
 * `packages/workflows/src/__tests__/hash-state-schema.test.ts` compares the two.
 */

function isMembers(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Members that say something about a value and not which values are allowed. Zod below 4.4 also writes the `id` of a named schema. */
const ANNOTATIONS: ReadonlySet<string> = new Set(['$schema', '$comment', 'title', 'description', 'examples', 'id']);

/** Lists whose order has no meaning. */
const UNORDERED: ReadonlySet<string> = new Set(['required', 'enum']);

/** Members that hold schemas: one, a list of them, or one for each name. Everything else holds values, which stay as they are. */
const SCHEMA_MEMBERS: ReadonlySet<string> = new Set([
  ...['items', 'contains', 'additionalProperties', 'propertyNames', 'unevaluatedItems', 'unevaluatedProperties'],
  ...['not', 'if', 'then', 'else'],
]);
const SCHEMA_LISTS: ReadonlySet<string> = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
const SCHEMAS_BY_NAME: ReadonlySet<string> = new Set(['properties', 'patternProperties', '$defs', 'definitions', 'dependentSchemas']);

/**
 * The formats for which Zod supplies the regular expression. A release of Zod
 * may correct it, and then the author has changed nothing. The pattern beside
 * a format that is not here may be the author's own, so it counts.
 */
const FORMATS_OF_ZOD: ReadonlySet<string> = new Set([
  ...['date-time', 'date', 'time', 'duration', 'email', 'ipv4', 'ipv6', 'cidrv4', 'cidrv6', 'mac', 'e164'],
  ...['uuid', 'guid', 'nanoid', 'cuid', 'cuid2', 'ulid', 'xid', 'ksuid', 'base64', 'base64url', 'jwt', 'emoji'],
]);

/** What Zod from 4.6 on writes as the format of `startsWith`, `endsWith` and `includes`. Their pattern says the same, with the text of the author. */
const CHECKS_NAMED_AS_FORMAT: ReadonlySet<string> = new Set(['starts_with', 'ends_with', 'includes']);

/**
 * The hash by which a push and the engine recognize the form of a state: the
 * SHA-256 of a normal form of its JSON Schema, in hexadecimal. The normal
 * form leaves out descriptions, and it evens out what releases of Zod write
 * differently for one and the same schema. What it cannot even out with
 * certainty stays as it is, so the worst of a new release is another hash.
 * The one change it does not show is another expression for a format of Zod.
 */
export function hashStateSchema(schema: JsonSchemaDocument): string {
  return sha256Hex(canonicalJson(normalForm(schema)));
}

/** A schema can also be `true` or `false`. */
function normalForm(schema: unknown): unknown {
  if (!isMembers(schema)) {
    return schema;
  }
  const members = Object.entries(schema)
    .filter(([name]) => !ANNOTATIONS.has(name))
    .map(([name, value]) => [name, normalMember(name, value)] as const);
  return withOneWayToChoose(withOneWayToMatch(Object.fromEntries(members)));
}

function normalMember(name: string, value: unknown): unknown {
  if (SCHEMA_MEMBERS.has(name)) {
    return normalForm(value);
  }
  if (SCHEMA_LISTS.has(name) && Array.isArray(value)) {
    return value.map(normalForm);
  }
  if (SCHEMAS_BY_NAME.has(name) && isMembers(value)) {
    return Object.fromEntries(Object.entries(value).map(([key, schema]) => [key, normalForm(schema)]));
  }
  return UNORDERED.has(name) && Array.isArray(value) ? value.map(canonicalJson).sort() : value;
}

/** Leaves out the pattern that a format of Zod brings, and the format that only repeats a pattern. */
function withOneWayToMatch(schema: JsonSchemaDocument): JsonSchemaDocument {
  const { format, pattern, ...rest } = schema;
  if (typeof format !== 'string') {
    return schema;
  }
  if (FORMATS_OF_ZOD.has(format)) {
    return { ...rest, format };
  }
  return CHECKS_NAMED_AS_FORMAT.has(format) ? { ...rest, ...(pattern === undefined ? {} : { pattern }) } : schema;
}

/**
 * Writes a choice of types as `anyOf`, and a choice within a choice as one.
 * Zod from 4.5 on writes `type` with a list where it can. What stands beside
 * the choice holds for each of its types, so it stays beside it.
 */
function withOneWayToChoose(schema: JsonSchemaDocument): JsonSchemaDocument {
  const { type, ...rest } = schema;
  if (Array.isArray(type) && schema.anyOf === undefined) {
    return { ...rest, anyOf: type.map((one: unknown) => ({ type: one })) };
  }
  return Array.isArray(schema.anyOf) ? { ...schema, anyOf: schema.anyOf.flatMap(choicesOf) } : schema;
}

function choicesOf(schema: unknown): readonly unknown[] {
  return isMembers(schema) && Object.keys(schema).length === 1 && Array.isArray(schema.anyOf) ? schema.anyOf : [schema];
}
