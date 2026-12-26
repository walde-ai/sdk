import { type JsonSchemaObjectShape, type JsonSchemaPart, branchesOf, shapeOf } from './json-schema-part';

/** The most values, and the most fields, a description names. */
const MAX_NAMED = 8;

/** The most objects and lists inside each other a description opens to show a difference. */
const MAX_LEVELS = 6;

/** `a, b or c`. */
function alternatives(texts: readonly string[]): string {
  const unique = [...new Set(texts)];
  const named = unique.length > MAX_NAMED ? [...unique.slice(0, MAX_NAMED), `${unique.length - MAX_NAMED} more`] : unique;
  return named.length === 1 ? named[0] : `${named.slice(0, -1).join(', ')} or ${named[named.length - 1]}`;
}

/**
 * `levels` is how many objects and lists inside each other are described; the
 * ones below are only named, which also ends a recursive schema.
 */
function describe(part: JsonSchemaPart, levels: number): string {
  const shape = shapeOf(part);
  switch (shape.kind) {
    case 'any':
      return 'any type';
    case 'opaque':
      return 'a combined type';
    case 'union':
      return alternatives(branchesOf(part).map((branch) => describe(branch, levels)));
    case 'values':
      return alternatives(shape.values.map((value) => JSON.stringify(value)));
    case 'string':
    case 'number':
    case 'boolean':
      return shape.kind;
    case 'array':
      return levels === 0 ? 'array' : describeItems(shape.items, levels - 1);
    case 'tuple':
      return levels === 0 ? 'tuple' : `tuple of ${shape.positions.map((position) => describe(position, levels - 1)).join(', ')}`;
    case 'object':
      return levels === 0 ? 'object' : describeObject(shape, levels - 1);
  }
}

function describeItems(items: JsonSchemaPart, levels: number): string {
  if (shapeOf(items).kind === 'any') {
    return 'array';
  }
  const text = describe(items, levels);
  return text.includes(' or ') ? `array of (${text})` : `array of ${text}`;
}

function describeObject(shape: JsonSchemaObjectShape, levels: number): string {
  if (shape.fields.size === 0 && typeof shape.others === 'object') {
    return `record of ${describe(shape.others, levels)}`;
  }
  const fields = [...shape.fields].map(([name, part]) => `${name}${shape.required.has(name) ? '' : '?'}: ${describe(part, levels)}`);
  const named = fields.length > MAX_NAMED ? [...fields.slice(0, MAX_NAMED), `and ${fields.length - MAX_NAMED} more`] : fields;
  return named.length === 0 ? 'object {}' : `object { ${named.join(', ')} }`;
}

/** The type of a schema in the words of the push's messages, such as `array of string`. */
export function describeJsonSchema(part: JsonSchemaPart): string {
  return describe(part, 1);
}

/** Two types that do not fit, each described as deep as it takes for the texts to differ. */
export function describeJsonSchemas(left: JsonSchemaPart, right: JsonSchemaPart): readonly [string, string] {
  let texts: readonly [string, string] = [describeJsonSchema(left), describeJsonSchema(right)];
  for (let levels = 2; levels <= MAX_LEVELS && texts[0] === texts[1]; levels += 1) {
    texts = [describe(left, levels), describe(right, levels)];
  }
  return texts;
}
