/** A schema inside a document. */
export type Schema = Readonly<Record<string, unknown>>;

/** The keywords that restrict a value. Everything else in a schema is an annotation, also a name that a project made up. */
const CONSTRAINTS: ReadonlySet<string> = new Set([
  '$ref', '$dynamicRef', 'allOf', 'anyOf', 'oneOf', 'not', 'if', 'then', 'else', 'type', 'enum', 'const',
  'properties', 'patternProperties', 'additionalProperties', 'propertyNames', 'unevaluatedProperties', 'required', 'minProperties', 'maxProperties', 'dependentSchemas', 'dependentRequired',
  'items', 'prefixItems', 'unevaluatedItems', 'contains', 'minContains', 'maxContains', 'minItems', 'maxItems', 'uniqueItems',
  'minLength', 'maxLength', 'pattern', 'format', 'contentEncoding', 'contentMediaType', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'multipleOf',
]);

/** Where a schema holds other schemas: one, a list of them, or one for each name. */
const WITH_ONE: ReadonlySet<string> = new Set(['items', 'additionalProperties', 'propertyNames', 'unevaluatedProperties', 'unevaluatedItems', 'contains', 'not', 'if', 'then', 'else']);
const WITH_LIST: ReadonlySet<string> = new Set(['allOf', 'anyOf', 'oneOf', 'prefixItems']);
const WITH_NAMES: ReadonlySet<string> = new Set(['properties', 'patternProperties', '$defs', 'dependentSchemas']);

/** The schema with each schema that it holds directly changed. A default, a constant, and the values of an enum hold none. */
export function withParts(schema: Schema, change: (part: unknown) => unknown): Schema {
  const changed = (keyword: string, value: unknown): unknown => {
    if (WITH_ONE.has(keyword)) {
      return change(value);
    }
    if (WITH_LIST.has(keyword) && Array.isArray(value)) {
      return value.map(change);
    }
    return WITH_NAMES.has(keyword) && isRecord(value) ? Object.fromEntries(Object.entries(value).map(([name, part]) => [name, change(part)])) : value;
  };
  return Object.fromEntries(Object.entries(schema).map(([keyword, value]) => [keyword, changed(keyword, value)]));
}

/** The keywords of a schema that restrict its values. */
export function constraintsOf(schema: Schema): readonly string[] {
  return Object.keys(schema).filter((keyword) => CONSTRAINTS.has(keyword));
}

export function isConstrained(schema: Schema): boolean {
  return constraintsOf(schema).length > 0;
}

/** Each value once, where two that are written alike are the same. */
export function withoutRepeats<T>(values: readonly T[]): readonly T[] {
  return [...new Map(values.map((value) => [JSON.stringify(value), value])).values()];
}

export function recordOf(value: unknown): Schema {
  return isRecord(value) ? value : {};
}

export function isRecord(value: unknown): value is Schema {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
