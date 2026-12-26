import type { JsonSchemaDocument } from './export-json-schema';
import { combinationsOf, joinedList, joinedObject, withOpenFields, withoutKeySchema } from './join-sides';
import { type JsonSchemaPart, resolvePart } from './json-schema-part';
import { isConstrained, isRecord, recordOf, type Schema, withoutRepeats, withParts } from './schema-keywords';

/** How many combinations of the branches of joined unions are written out in one document. Joins inside each other multiply them. */
const MAX_COMBINATIONS = 128;

/**
 * Writes every join of a document as the one schema that it means. zod's
 * `.and(...)` pools the fields of both sides, and in JSON Schema each side of
 * an `allOf` refuses the fields that only the other one declares. zod folds
 * plain objects itself and leaves an object with a description, a record, a
 * list, a definition, and a second union apart; an older zod leaves all. What
 * cannot be folded stays an `allOf` whose sides no longer refuse other fields.
 */
export function foldJoins(document: JsonSchemaDocument): JsonSchemaDocument {
  return new JoinFolder(document).fold();
}

class JoinFolder {
  /** The names of the definitions that the folding adds, by what each is made of. */
  private readonly names = new Map<string, string>();
  private readonly definitions = new Map<string, unknown>();
  private combinations = 0;

  constructor(private readonly document: JsonSchemaDocument) {}

  fold(): JsonSchemaDocument {
    const folded = this.folded(this.document) as Schema;
    return this.definitions.size === 0 ? folded : { ...folded, $defs: { ...recordOf(folded.$defs), ...Object.fromEntries(this.definitions) } };
  }

  private folded(schema: unknown): unknown {
    if (!isRecord(schema)) {
      return schema;
    }
    const { allOf, ...own } = schema;
    // Beside a constraint of its own, an `allOf` holds further rules for one value, such as a second pattern.
    return Array.isArray(allOf) && !isConstrained(own) ? { ...this.joined(allOf), ...this.withFoldedParts(own) } : this.withFoldedParts(schema);
  }

  private withFoldedParts(schema: Schema): Schema {
    return withParts(withOpenFields(schema), (part) => this.folded(part));
  }

  /** A join with a reference can contain itself, so it is a definition. */
  private joined(sides: readonly unknown[]): Schema {
    return sides.some(isReference) ? this.defined(JSON.stringify(sides), () => this.joinOf(sides)) : this.joinOf(sides);
  }

  /** A reference to the definition that `make` answers. Its name is known before, so it can refer to itself. */
  private defined(key: string, make: () => unknown): Schema {
    const known = this.names.get(key);
    const name = known ?? this.freeName();
    if (known === undefined) {
      this.names.set(key, name);
      this.definitions.set(name, make());
    }
    return { $ref: `#/$defs/${name}` };
  }

  private freeName(): string {
    const taken = recordOf(this.document.$defs);
    let number = this.names.size + 1;
    while (Object.hasOwn(taken, `join${number}`) || [...this.names.values()].includes(`join${number}`)) {
      number += 1;
    }
    return `join${number}`;
  }

  private joinOf(sides: readonly unknown[]): Schema {
    const parts = sides.flatMap((side) => this.partsOf(side, new Set()));
    const constrained = withoutRepeats(parts.filter(isConstrained));
    // A side without a rule takes any value, and with it any field.
    const isOpen = parts.some((part) => !isConstrained(part));
    if (constrained.length === 0) {
      return {};
    }
    if (constrained.length === 1 && !isOpen) {
      return this.withFoldedParts(constrained[0]);
    }
    const whole = this.wholeOf(constrained, isOpen);
    if (whole === null) {
      const sidesApart = constrained.map((part) => this.opened(part));
      return sidesApart.length === 1 ? sidesApart[0] : { allOf: sidesApart };
    }
    const standIn = parts.find((part) => Object.hasOwn(part, 'default'));
    return standIn === undefined ? whole : { ...whole, default: standIn.default };
  }

  /** The one schema that the sides mean together, or null when they cannot be folded. */
  private wholeOf(sides: readonly Schema[], isOpen: boolean): Schema | null {
    const combinations = combinationsOf(sides, MAX_COMBINATIONS - this.combinations);
    if (combinations === null) {
      const whole = joinedObject(sides, isOpen) ?? joinedList(sides, isOpen);
      return whole === null ? null : this.withFoldedParts(whole);
    }
    this.combinations += combinations.length - 1;
    const joins = combinations.map((combination) => this.joined(isOpen ? [...combination, {}] : combination));
    return joins.length === 1 ? joins[0] : { anyOf: joins };
  }

  /**
   * A side of a join that stays, without what refuses a field that only
   * another side declares. Two sides can also describe one field, so this goes
   * through all of its parts.
   */
  private opened(side: Schema): Schema {
    const { $ref: reference, $defs: _definitions, ...own } = withoutKeySchema(side);
    const { additionalProperties: others, ...rest } = own;
    const open = withParts(others === false ? rest : own, (part) => (isRecord(part) ? this.opened(part) : part));
    if (typeof reference !== 'string') {
      return open;
    }
    const target = this.targetOf(reference);
    return { ...open, ...(target === null ? { $ref: reference } : this.defined(`open ${reference}`, () => (isRecord(target.schema) ? this.opened(target.schema) : target.schema))) };
  }

  private targetOf(reference: string): JsonSchemaPart | null {
    return resolvePart({ document: this.document, schema: { $ref: reference } });
  }

  /** What a side consists of: the schema that a reference leads to, and the sides of a join in the join. */
  private partsOf(side: unknown, seen: ReadonlySet<unknown>): readonly Schema[] {
    if (!isRecord(side)) {
      return [{}];
    }
    if (seen.has(side)) {
      return [];
    }
    // The definitions of a document stay in one place, also when a side refers to the document itself.
    const { $ref: reference, allOf, $defs: _definitions, ...own } = side;
    const target = typeof reference === 'string' ? this.targetOf(reference) : null;
    const isLost = reference !== undefined && target === null;
    if (isLost) {
      return [side];
    }
    if (target === null && !Array.isArray(allOf)) {
      return [own];
    }
    const further = [...(target === null ? [] : [target.schema]), ...(Array.isArray(allOf) ? allOf : [])];
    const parts = further.flatMap((inner) => this.partsOf(inner, new Set([...seen, side])));
    if (isConstrained(own)) {
      return [own, ...parts];
    }
    return Object.hasOwn(own, 'default') && parts.length > 0 ? [{ ...parts[0], default: own.default }, ...parts.slice(1)] : parts;
  }
}

/** Whether a side of a join leads to a definition, itself or through a join in the join. */
function isReference(side: unknown): boolean {
  return isRecord(side) && (typeof side.$ref === 'string' || (Array.isArray(side.allOf) && side.allOf.some(isReference)));
}
