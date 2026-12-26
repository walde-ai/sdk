import { constraintsOf, isRecord, recordOf, type Schema, withoutRepeats } from './schema-keywords';

const OF_OBJECTS: ReadonlySet<string> = new Set(['type', 'properties', 'required', 'additionalProperties']);
const OF_LISTS: ReadonlySet<string> = new Set(['type', 'items', 'prefixItems', 'minItems', 'maxItems']);

/** One side of a join that is an object. */
interface ObjectSide {
  readonly fields: Schema;
  readonly required: readonly string[];
  /** What describes the other fields; false refuses them. */
  readonly others: unknown;
}

/** One side of a join that is a list or a tuple. */
interface ListSide {
  readonly positions: readonly unknown[];
  readonly rest: unknown;
  readonly minItems: number | null;
  readonly maxItems: number | null;
}

const ANY_OBJECT: ObjectSide = Object.freeze({ fields: Object.freeze({}), required: Object.freeze([]), others: Object.freeze({}) });
const ANY_LIST: ListSide = Object.freeze({ positions: Object.freeze([]), rest: Object.freeze({}), minItems: null, maxItems: null });

/** The object that the sides describe together, or null when one of them says more than this can join. */
export function joinedObject(sides: readonly Schema[], isOpen: boolean): Schema | null {
  const objects = sides.map(objectSideOf);
  if (!objects.every((side) => side !== null)) {
    return null;
  }
  const all = isOpen ? [...objects, ANY_OBJECT] : objects;
  const names = withoutRepeats(all.flatMap(({ fields }) => Object.keys(fields)));
  const describing = (name: string): readonly unknown[] =>
    all.flatMap(({ fields, others }) => (Object.hasOwn(fields, name) ? [fields[name]] : schemasIn(others)));
  const required = withoutRepeats(all.flatMap((side) => side.required));
  const others = all.flatMap((side) => schemasIn(side.others));
  return {
    type: 'object',
    properties: Object.fromEntries(names.map((name) => [name, joinOfSchemas(describing(name))])),
    ...(required.length === 0 ? {} : { required }),
    // As in zod, a field that no side declares is refused only when every side refuses it.
    additionalProperties: others.length === 0 ? false : joinOfSchemas(others),
  };
}

function objectSideOf(side: Schema): ObjectSide | null {
  const schema = withOpenFields(withoutKeySchema(side));
  if (schema.type !== 'object' || constraintsOf(schema).some((keyword) => !OF_OBJECTS.has(keyword))) {
    return null;
  }
  const { properties, required, additionalProperties: others = {} } = schema;
  return { fields: recordOf(properties), required: Array.isArray(required) ? required.filter((name) => typeof name === 'string') : [], others };
}

/**
 * zod writes a plain object joined with a loose one as one object that says
 * nothing about further fields. The loose side keeps every field that it does
 * not declare as it came, so the fields inside such a one are not known either.
 */
export function withOpenFields(schema: Schema): Schema {
  const says = (keyword: string): boolean => Object.hasOwn(schema, keyword);
  return schema.type !== 'object' || !isRecord(schema.properties) || ['additionalProperties', 'patternProperties', 'propertyNames'].some(says)
    ? schema
    : { ...schema, properties: Object.fromEntries(Object.entries(schema.properties).map(([name, field]) => [name, { allOf: [field, {}] }])) };
}

/**
 * A record as an object. In a join, zod takes a key that the record refuses
 * for a field that this side does not declare, so the other side can have it.
 */
export function withoutKeySchema(schema: Schema): Schema {
  if (!isRecord(schema.propertyNames)) {
    return schema;
  }
  const { propertyNames: keys, additionalProperties: values = {}, ...rest } = schema;
  const names = namesOf(keys);
  if (names !== null) {
    return { ...rest, properties: Object.fromEntries(names.map((name) => [name, values])), additionalProperties: false };
  }
  const [keyword, ...more] = constraintsOf(keys).filter((constraint) => constraint !== 'type');
  if (keyword === undefined) {
    return { ...rest, additionalProperties: values };
  }
  // Which keys the values belong to can be said for a pattern alone.
  return keyword === 'pattern' && more.length === 0 ? { ...rest, patternProperties: { [String(keys.pattern)]: values }, additionalProperties: false } : rest;
}

/** The keys that the schema of a key takes, or null when it lists none. */
function namesOf(keys: Schema): readonly string[] | null {
  const branches = keys.anyOf ?? keys.oneOf;
  if (Array.isArray(branches)) {
    const names = branches.map((branch) => namesOf(recordOf(branch)));
    return names.every((list) => list !== null) ? names.flat() : null;
  }
  const values = Object.hasOwn(keys, 'const') ? [keys.const] : keys.enum;
  return Array.isArray(values) ? values.map(String) : null;
}

/** The same for lists and tuples: an element belongs to what each side says about its position. */
export function joinedList(sides: readonly Schema[], isOpen: boolean): Schema | null {
  const lists = sides.map(listSideOf);
  if (!lists.every((side) => side !== null)) {
    return null;
  }
  const all = isOpen ? [...lists, ANY_LIST] : lists;
  const elementOf = (schemas: readonly unknown[]): unknown => (schemas.includes(false) ? false : joinOfSchemas(schemas.flatMap(schemasIn)));
  const length = Math.max(...all.map(({ positions }) => positions.length));
  const limits = (limitOf: (side: ListSide) => number | null): readonly number[] => all.map(limitOf).filter((limit) => limit !== null);
  const [fewest, most] = [limits(({ minItems }) => minItems), limits(({ maxItems }) => maxItems)];
  return {
    type: 'array',
    ...(length === 0 ? {} : { prefixItems: Array.from({ length }, (_, index) => elementOf(all.map(({ positions, rest }) => (index < positions.length ? positions[index] : rest)))) }),
    ...(all.every(({ rest }) => rest === undefined) ? {} : { items: elementOf(all.map(({ rest }) => rest)) }),
    ...(fewest.length === 0 ? {} : { minItems: Math.max(...fewest) }),
    ...(most.length === 0 ? {} : { maxItems: Math.min(...most) }),
  };
}

function listSideOf(schema: Schema): ListSide | null {
  if (schema.type !== 'array' || constraintsOf(schema).some((keyword) => !OF_LISTS.has(keyword))) {
    return null;
  }
  const { prefixItems, items, minItems, maxItems } = schema;
  return {
    positions: Array.isArray(prefixItems) ? prefixItems : [],
    rest: items,
    minItems: typeof minItems === 'number' ? minItems : null,
    maxItems: typeof maxItems === 'number' ? maxItems : null,
  };
}

/**
 * The sides with one branch chosen from each union among them, without the
 * choices that no value fits. Null without a union, and when there are more
 * than `limit`.
 */
export function combinationsOf(sides: readonly Schema[], limit: number): readonly (readonly Schema[])[] | null {
  const unions = sides.map(branchesOf);
  const count = unions.reduce((product, branches) => product * (branches?.length ?? 1), 1);
  if (unions.every((branches) => branches === null) || count > limit) {
    return null;
  }
  const all = sides.reduce<readonly (readonly Schema[])[]>(
    (chosen, side, index) => chosen.flatMap((before) => (unions[index] ?? [side]).map((branch) => [...before, branch])),
    [[]],
  );
  const possible = all.filter((combination) => typesOf(combination).size <= 1);
  return possible.length === 0 ? null : possible;
}

/** The branches of a schema that is a union and nothing else, or null. */
function branchesOf(schema: Schema): readonly Schema[] | null {
  const [keyword, ...more] = constraintsOf(schema);
  const branches = keyword === 'anyOf' || keyword === 'oneOf' ? schema[keyword] : undefined;
  return more.length === 0 && Array.isArray(branches) && branches.every(isRecord) ? branches : null;
}

function typesOf(schemas: readonly Schema[]): ReadonlySet<string> {
  const types = schemas.map(({ type }) => type).filter((type) => typeof type === 'string');
  return new Set(types.map((type) => (type === 'integer' ? 'number' : type)));
}

function joinOfSchemas(schemas: readonly unknown[]): unknown {
  return schemas.length === 1 ? schemas[0] : schemas.length === 0 ? {} : { allOf: schemas };
}

function schemasIn(described: unknown): readonly unknown[] {
  return described === undefined || described === false ? [] : [described];
}
