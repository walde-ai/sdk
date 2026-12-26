import { type JsonSchemaObjectShape, type JsonSchemaPart, type JsonSchemaShape, type JsonSchemaTupleShape, branchesOf, hasDefault, resolvePart, shapeOf, soleBranchOf } from './json-schema-part';

/** Whether every value of one schema fits another; `unknown` when the schemas do not say. */
export type JsonSchemaCompatibility = 'compatible' | 'incompatible' | 'unknown';

type Comparison = () => JsonSchemaCompatibility;

/** The worst answer: one difference decides, and one unknown leaves the whole unknown. */
function every(comparisons: Iterable<Comparison>): JsonSchemaCompatibility {
  let answer: JsonSchemaCompatibility = 'compatible';
  for (const comparison of comparisons) {
    const result = comparison();
    if (result === 'incompatible') {
      return result;
    }
    answer = result === 'unknown' ? result : answer;
  }
  return answer;
}

/** The best answer: one that fits decides, and one unknown leaves the whole unknown. */
function some(comparisons: Iterable<Comparison>): JsonSchemaCompatibility {
  let answer: JsonSchemaCompatibility = 'incompatible';
  for (const comparison of comparisons) {
    const result = comparison();
    if (result === 'compatible') {
      return result;
    }
    answer = result === 'unknown' ? result : answer;
  }
  return answer;
}

function fits(condition: boolean): JsonSchemaCompatibility {
  return condition ? 'compatible' : 'incompatible';
}

function compareValue(value: unknown, target: JsonSchemaPart): JsonSchemaCompatibility {
  const shape = shapeOf(target);
  switch (shape.kind) {
    case 'any':
      return 'compatible';
    case 'opaque':
      return 'unknown';
    case 'union':
      return some(branchesOf(target).map((branch) => () => compareValue(value, branch)));
    case 'values':
      return fits(shape.values.includes(value));
    case 'string':
    case 'number':
    case 'boolean':
      return fits(typeof value === shape.kind);
    case 'array':
    case 'tuple':
    case 'object':
      return typeof value === 'object' && value !== null ? 'unknown' : 'incompatible';
  }
}

/** The pairs of schemas whose comparison has begun, by the source. */
class OpenPairs {
  private readonly targetsBySource = new Map<unknown, Set<unknown>>();

  /** Runs a comparison, unless the same two schemas are being compared already: then they count as compatible. */
  run(source: unknown, target: unknown, comparison: Comparison): JsonSchemaCompatibility {
    const targets = this.targetsBySource.get(source) ?? new Set();
    if (targets.has(target)) {
      return 'compatible';
    }
    this.targetsBySource.set(source, targets.add(target));
    const answer = comparison();
    targets.delete(target);
    return answer;
  }
}

class JsonSchemaComparison {
  private readonly openPairs = new OpenPairs();

  /** `withoutDefaults` compares what no default is filled into; it is null when none is filled anywhere. */
  constructor(private readonly withoutDefaults: JsonSchemaComparison | null) {}

  compare(source: JsonSchemaPart, target: JsonSchemaPart): JsonSchemaCompatibility {
    const from = resolvePart(source);
    const to = resolvePart(target);
    if (from === null || to === null) {
      return 'unknown';
    }
    return this.openPairs.run(from.schema, to.schema, () => this.compareResolved(from, to));
  }

  private compareResolved(source: JsonSchemaPart, target: JsonSchemaPart): JsonSchemaCompatibility {
    const from = shapeOf(source);
    const to = shapeOf(target);
    if (to.kind === 'any') {
      return 'compatible';
    }
    if (to.kind === 'opaque' || from.kind === 'opaque') {
      return 'unknown';
    }
    if (from.kind === 'union') {
      return every(from.branches.map((branch) => () => this.compare(branch, target)));
    }
    if (from.kind === 'values' || from.kind === 'boolean') {
      const values = from.kind === 'values' ? from.values : [true, false];
      return every(values.map((value) => () => compareValue(value, target)));
    }
    if (to.kind === 'union') {
      // A value does not say which of several branches it means, so none of their defaults is filled in.
      const comparison = soleBranchOf(target) === null ? this.unfilled : this;
      return some(to.branches.map((branch) => () => comparison.compare(source, branch)));
    }
    if (from.kind === 'any') {
      return 'unknown';
    }
    return this.compareTyped(from, to);
  }

  private compareTyped(from: JsonSchemaShape, to: JsonSchemaShape): JsonSchemaCompatibility {
    if (to.kind === 'array' && from.kind === 'array') {
      return this.compare(from.items, to.items);
    }
    if (to.kind === 'array' && from.kind === 'tuple') {
      return every([...from.positions, ...(from.rest === null ? [] : [from.rest])].map((item) => () => this.compare(item, to.items)));
    }
    if (to.kind === 'tuple' && from.kind === 'tuple') {
      return this.compareTuples(from, to);
    }
    if (to.kind === 'object' && from.kind === 'object') {
      return this.compareObjects(from, to);
    }
    return fits(from.kind === to.kind);
  }

  private compareTuples(from: JsonSchemaTupleShape, to: JsonSchemaTupleShape): JsonSchemaCompatibility {
    const { rest } = to;
    if (from.requiredCount < this.neededCount(to) || (rest === null && (from.rest !== null || from.positions.length > to.positions.length))) {
      return 'incompatible';
    }
    const items = [...from.positions, ...(from.rest === null ? [] : [from.rest])];
    return every(items.map((item, index) => () => {
      const position = to.positions[index] ?? rest;
      return position === null ? 'incompatible' : this.compare(item, position);
    }));
  }

  private get unfilled(): JsonSchemaComparison {
    return this.withoutDefaults ?? this;
  }

  /** How many positions of the target the source must give. The last ones may be absent when each has a default. */
  private neededCount({ positions, requiredCount }: JsonSchemaTupleShape): number {
    return positions.slice(0, requiredCount).map((position) => this.isFilled(position)).lastIndexOf(false) + 1;
  }

  /** Whether the target receives the part when the source leaves it out. */
  private isFilled(part: JsonSchemaPart | undefined): boolean {
    return this.withoutDefaults !== null && part !== undefined && hasDefault(part);
  }

  private compareObjects(from: JsonSchemaObjectShape, to: JsonSchemaObjectShape): JsonSchemaCompatibility {
    const missing = [...to.required].some((name) => !from.required.has(name) && !this.isFilled(to.fields.get(name)));
    if (missing) {
      return 'incompatible';
    }
    const names = new Set([...to.required, ...to.fields.keys(), ...from.fields.keys()]);
    return every([
      ...[...names].map((name) => () => this.compareField(name, from, to)),
      () => this.compareOthers(from, to),
    ]);
  }

  /** One name of either object: a field the source may leave out fits when nothing says otherwise. */
  private compareField(name: string, from: JsonSchemaObjectShape, to: JsonSchemaObjectShape): JsonSchemaCompatibility {
    const source = from.fields.get(name) ?? from.others;
    const target = to.fields.get(name) ?? to.others;
    if (source === 'refused' || source === 'unsaid' || target === 'unsaid') {
      return 'compatible';
    }
    if (target === 'refused') {
      return 'incompatible';
    }
    return this.compare(source, target);
  }

  /** The fields the source does not name. Whether an open source has any is not said, so a strict target leaves it unknown. */
  private compareOthers(from: JsonSchemaObjectShape, to: JsonSchemaObjectShape): JsonSchemaCompatibility {
    if (from.others === 'refused' || from.others === 'unsaid' || to.others === 'unsaid') {
      return 'compatible';
    }
    return to.others === 'refused' ? 'unknown' : this.compare(from.others, to.others);
  }
}

/**
 * Whether every value `source` describes is one `target` accepts, by type and
 * not by the limits on values, as TypeScript compares two types. Each part is
 * resolved inside its own document, so the two may come from different
 * schemas and different exports.
 */
export function compareJsonSchemas(source: JsonSchemaPart, target: JsonSchemaPart): JsonSchemaCompatibility {
  return new JsonSchemaComparison(null).compare(source, target);
}

/**
 * The same for a value that is given the defaults of `target` first, as the
 * platform does with the state of a new run: a field that `target` requires
 * may be absent when it has a default. None is filled into a union that has
 * several branches beside null.
 */
export function compareJsonSchemasWithDefaults(source: JsonSchemaPart, target: JsonSchemaPart): JsonSchemaCompatibility {
  return new JsonSchemaComparison(new JsonSchemaComparison(null)).compare(source, target);
}
