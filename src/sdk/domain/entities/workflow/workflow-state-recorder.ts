import { compareJsonSchemas } from '@/sdk/domain/entities/json-schema/compare-json-schemas';
import { describeJsonSchema } from '@/sdk/domain/entities/json-schema/describe-json-schema';
import type { JsonSchemaDocument } from '@/sdk/domain/entities/json-schema/export-json-schema';
import { type JsonSchemaPart, type JsonSchemaShape, branchesOf, documentPart, shapeOf } from '@/sdk/domain/entities/json-schema/json-schema-part';

import {
  type WorkflowComparisonOperator, type WorkflowCondition, type WorkflowConditionCallback, type WorkflowConditionNode,
  type WorkflowConditionPath, type WorkflowConditionValue, WORKFLOW_REFERENCE_PATH, conditionOf, describeNoCondition, isWorkflowCondition,
} from './workflow-condition';
import type { StateField } from './state-field';

/** Why a condition is refused. `path`, `type` and `value` are texts for the message. */
export type WorkflowConditionFinding =
  | { readonly kind: 'returned'; readonly type: string }
  | { readonly kind: 'dropped' }
  | { readonly kind: 'field'; readonly path: string }
  | { readonly kind: 'method'; readonly method: string; readonly path: string; readonly type: string }
  | { readonly kind: 'value'; readonly path: string; readonly value: string; readonly type: string };

export type RecordedCondition =
  | { readonly kind: 'recorded'; readonly node: WorkflowConditionNode }
  | { readonly kind: 'refused'; readonly findings: readonly WorkflowConditionFinding[] };

/** What a callback that should name one field answers. */
export type RecordedField =
  | StateField & { readonly kind: 'field' }
  /** The field at `path`, and something else when that field is absent. */
  | { readonly kind: 'fallback'; readonly path: WorkflowConditionPath }
  /** The state declares no field at `path`. */
  | { readonly kind: 'undeclared'; readonly path: WorkflowConditionPath }
  | { readonly kind: 'none' };

const NO_FIELD: RecordedField = Object.freeze({ kind: 'none' });

type FieldKind = 'string' | 'number' | 'boolean' | 'array' | 'object';

const EVERY_KIND: readonly FieldKind[] = ['string', 'number', 'boolean', 'array', 'object'];

const COMPARISONS: Readonly<Record<string, WorkflowComparisonOperator>> = Object.freeze({
  equals: 'eq',
  notEquals: 'ne',
  greaterThan: 'gt',
  greaterThanOrEqual: 'gte',
  lessThan: 'lt',
  lessThanOrEqual: 'lte',
});

/** The members of a field beside its own fields, with the kinds of field that offer each. */
const OFFERED_TO: Readonly<Record<string, readonly FieldKind[]>> = Object.freeze({
  equals: ['string', 'number', 'boolean'],
  notEquals: ['string', 'number', 'boolean'],
  greaterThan: ['string', 'number'],
  greaterThanOrEqual: ['string', 'number'],
  lessThan: ['string', 'number'],
  lessThanOrEqual: ['string', 'number'],
  isEmpty: EVERY_KIND,
  isNotEmpty: EVERY_KIND,
  length: ['string', 'array'],
});

const LENGTH_PART: JsonSchemaPart = documentPart({ type: 'number' });

function kindOfShape(shape: JsonSchemaShape): readonly FieldKind[] {
  switch (shape.kind) {
    case 'string':
    case 'number':
    case 'boolean':
    case 'array':
    case 'object':
      return [shape.kind];
    case 'tuple':
      return ['array'];
    case 'values':
      return shape.values.filter((value) => value !== null).map((value) => typeof value as FieldKind);
    // A type that is not known offers everything, as the engine reads whatever is there.
    case 'any':
    case 'opaque':
    case 'union':
      return [];
  }
}

/** The type of the field that a path leads to, or null when nothing declares one there. */
export function partAt(state: JsonSchemaPart, path: WorkflowConditionPath): JsonSchemaPart | null {
  return path.reduce<JsonSchemaPart | null>((part, name) => (part === null ? null : declaredField(part, name) ?? undeclaredField(part, name)), state);
}

/** The field that a callback has named, with its type. The recorder found the path in the same schema, so the type is there. */
export function stateFieldAt(stateSchema: JsonSchemaDocument, path: WorkflowConditionPath): StateField {
  const part = partAt(documentPart(stateSchema), path);
  if (part === null) {
    throw new Error(`The state declares no "${path.join('.')}", which a callback has read from it.`);
  }
  return { path, part };
}

/** The kinds of value a field has beside null. Empty when the schema leaves the type open. */
function kindsOf(part: JsonSchemaPart): readonly FieldKind[] {
  return [...new Set(branchesOf(part).flatMap((branch) => kindOfShape(shapeOf(branch))))];
}

/** Whether a field holds a text, or null, and never anything else. */
export function isTextPart(part: JsonSchemaPart): boolean {
  const kinds = kindsOf(part);
  return !isOpen(part) && kinds.length === 1 && kinds[0] === 'string';
}

function isOpen(part: JsonSchemaPart): boolean {
  return branchesOf(part).some((branch) => ['any', 'opaque'].includes(shapeOf(branch).kind));
}

/** One part for the types a field has in the objects of a union. */
function unionOf(parts: readonly JsonSchemaPart[]): JsonSchemaPart | null {
  if (parts.length < 2) {
    return parts[0] ?? null;
  }
  return { document: parts[0].document, schema: { anyOf: parts.map((part) => part.schema) } };
}

/** The type of a field its object declares by name, or null. */
function declaredField(part: JsonSchemaPart, name: string): JsonSchemaPart | null {
  return unionOf(branchesOf(part).flatMap((branch) => {
    const shape = shapeOf(branch);
    const field = shape.kind === 'object' ? shape.fields.get(name) : undefined;
    return field === undefined ? [] : [field];
  }));
}

/** The type of a field of a record, or of a field below one whose type is open; null when neither is there. */
function undeclaredField(part: JsonSchemaPart, name: string): JsonSchemaPart | null {
  return unionOf(branchesOf(part).flatMap((branch) => {
    const shape = shapeOf(branch);
    if (shape.kind === 'any' || shape.kind === 'opaque') {
      return [documentPart({})];
    }
    const others = shape.kind === 'object' && !shape.fields.has(name) ? shape.others : 'refused';
    return typeof others === 'object' ? [others] : [];
  }));
}

function describeValue(value: unknown): string {
  switch (typeof value) {
    case 'string':
      return JSON.stringify(value);
    case 'number':
    case 'boolean':
    case 'undefined':
      return String(value);
    default:
      return describeNoCondition(value);
  }
}

function isConditionValue(value: unknown): value is WorkflowConditionValue {
  return typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value));
}

/** The field, or the length of one, that a comparison reads. */
interface Operand {
  readonly part: JsonSchemaPart;
  readonly path: WorkflowConditionPath;
  readonly isLength: boolean;
}

function textOf(operand: Operand): string {
  return [...operand.path, ...(operand.isLength ? ['length'] : [])].join('.');
}

function fitsOperand(operand: Operand, operator: WorkflowComparisonOperator, value: WorkflowConditionValue): boolean {
  if (operator === 'eq' || operator === 'ne') {
    return compareJsonSchemas(documentPart({ const: value }), operand.part) !== 'incompatible';
  }
  return typeof value !== 'boolean' && (isOpen(operand.part) || kindsOf(operand.part).includes(typeof value as FieldKind));
}

/**
 * One run of a callback. Every comparison and every combination it builds is
 * numbered; the one numbered `withheld` is answered as `false`, which a
 * callback notices only when it uses a condition as a boolean.
 */
class ConditionRun {
  readonly findings: WorkflowConditionFinding[] = [];
  readonly comparisons: WorkflowConditionNode[] = [];
  private builtCount = 0;

  constructor(private readonly withheld: number | null) {}

  get built(): number {
    return this.builtCount;
  }

  compare(node: WorkflowConditionNode): WorkflowCondition {
    this.comparisons.push(node);
    return this.build(node);
  }

  /** Notes a problem and answers a condition, so the callback goes on and shows its other problems. */
  refuse(finding: WorkflowConditionFinding): WorkflowCondition {
    this.findings.push(finding);
    return conditionOf({ kind: 'always' });
  }

  private readonly build = (node: WorkflowConditionNode): WorkflowCondition => {
    const index = this.builtCount;
    this.builtCount += 1;
    return index === this.withheld ? (false as never) : conditionOf(node, this.build);
  };
}

/** Builds what `s` and its fields answer during one run. */
class StateReferences {
  private readonly fields = new WeakMap<object, StateField>();
  /** By what a callback got for a name that nothing declares, or below it: the path up to that name. */
  private readonly undeclaredPaths = new WeakMap<object, WorkflowConditionPath>();

  /** `absent` is a field that answers undefined, as an optional field of a real state does. */
  constructor(private readonly run: ConditionRun, private readonly absent: WorkflowConditionPath | null = null) {}

  /** The field a value stands for, or null for one that is not a field of the state. */
  fieldOf(value: unknown): StateField | null {
    return (typeof value === 'object' && value !== null ? this.fields.get(value) : undefined) ?? null;
  }

  /** The path of the name nothing declares that a value stands for, or null for any other value. */
  undeclaredPathOf(value: unknown): WorkflowConditionPath | null {
    return ((typeof value === 'object' || typeof value === 'function') && value !== null ? this.undeclaredPaths.get(value) : undefined) ?? null;
  }

  /** The state itself, which offers only its fields. */
  state(part: JsonSchemaPart): unknown {
    return this.proxy([], (name) => {
      const field = declaredField(part, name) ?? undeclaredField(part, name);
      return field === null ? this.undeclared([name], null) : this.field({ part: field, path: [name], isLength: false });
    });
  }

  private field(operand: Operand): unknown {
    const { part, path, isLength } = operand;
    if (this.absent !== null && this.absent.length === path.length && this.absent.every((name, index) => name === path[index])) {
      return undefined;
    }
    const reference = this.proxy(isLength ? [...path, 'length'] : path, (name) => {
      const declared = declaredField(part, name);
      if (declared !== null) {
        return this.field({ part: declared, path: [...path, name], isLength: false });
      }
      if (Object.hasOwn(OFFERED_TO, name)) {
        return this.member(operand, name);
      }
      const other = undeclaredField(part, name);
      return other === null ? this.undeclared([...path, ...(isLength ? ['length'] : []), name], operand) : this.field({ part: other, path: [...path, name], isLength: false });
    });
    if (!isLength) {
      this.fields.set(reference, { path, part });
    }
    return reference;
  }

  private member(operand: Operand, name: string): unknown {
    const offered = !(operand.isLength && !Object.hasOwn(COMPARISONS, name))
      && (isOpen(operand.part) || kindsOf(operand.part).every((kind) => OFFERED_TO[name].includes(kind)));
    if (name === 'length') {
      if (offered) {
        return this.field({ part: LENGTH_PART, path: operand.path, isLength: true });
      }
      this.run.refuse(this.methodFinding(operand, name));
      return this.unknown(operand.path, null);
    }
    return (value: unknown): WorkflowCondition => {
      if (!offered) {
        return this.run.refuse(this.methodFinding(operand, name));
      }
      if (name === 'isEmpty' || name === 'isNotEmpty') {
        return this.run.compare({ kind: name === 'isEmpty' ? 'empty' : 'notEmpty', path: operand.path });
      }
      return this.comparison(operand, COMPARISONS[name], value);
    };
  }

  private comparison(operand: Operand, operator: WorkflowComparisonOperator, value: unknown): WorkflowCondition {
    if (!isConditionValue(value) || !fitsOperand(operand, operator, value)) {
      return this.run.refuse({ kind: 'value', path: textOf(operand), value: describeValue(value), type: describeJsonSchema(operand.part) });
    }
    if (operand.isLength) {
      return this.run.compare({ kind: 'length', path: operand.path, operator, value: value as number });
    }
    return this.run.compare({ kind: 'compare', path: operand.path, operator, value });
  }

  private methodFinding(operand: Operand, method: string): WorkflowConditionFinding {
    return { kind: 'method', method, path: textOf(operand), type: kindsOf(operand.part).join(' or ') };
  }

  /** A name nothing declares. Called on a field, it was meant as a method, and the finding says so. */
  private undeclared(path: WorkflowConditionPath, owner: Operand | null): unknown {
    const index = this.run.findings.length;
    this.run.refuse({ kind: 'field', path: path.join('.') });
    return this.unknown(path, path, () => {
      if (owner !== null) {
        this.run.findings[index] = this.methodFinding(owner, path[path.length - 1]);
      }
    });
  }

  /** What follows a refused name: it accepts everything and reports nothing more. `undeclared` is the path of a name that nothing declares. */
  private unknown(path: WorkflowConditionPath, undeclared: WorkflowConditionPath | null, whenCalled: () => void = () => undefined): unknown {
    const reference = this.proxy(path, (name) => this.unknown([...path, name], undeclared), () => {
      whenCalled();
      return conditionOf({ kind: 'always' });
    });
    if (undeclared !== null) {
      this.undeclaredPaths.set(reference, undeclared);
    }
    return reference;
  }

  private proxy(path: WorkflowConditionPath, read: (name: string) => unknown, call?: () => WorkflowCondition): object {
    const text = path.join('.');
    return new Proxy(call ?? Object.freeze({}), {
      get: (_target, name) => {
        if (typeof name === 'string') {
          return read(name);
        }
        // Without this, `s.count > 3` throws before the push can say what the callback returned.
        if (name === Symbol.toPrimitive) {
          return () => text;
        }
        return name === WORKFLOW_REFERENCE_PATH ? text : undefined;
      },
    });
  }
}

/** The comparisons inside a condition. */
function comparisonsOf(node: WorkflowConditionNode): readonly WorkflowConditionNode[] {
  return node.kind === 'and' || node.kind === 'or' ? node.conditions.flatMap(comparisonsOf) : [node];
}

/**
 * Whether the callback decides with JavaScript on the result of a comparison.
 * A condition is an object, so `a || b` answers `a` and never builds `b`: the
 * callback runs again with each condition in turn answered as `false`, and a
 * comparison that appears only then is one the condition would have lost.
 */
function branchesOnConditions(run: ConditionRun, repeat: (withheld: number) => ConditionRun): boolean {
  return Array.from({ length: run.built }, (_unused, index) => repeat(index))
    .some((repeated) => repeated.comparisons.length > run.comparisons.length);
}

/**
 * Runs the callback of `when` against a stand-in for the state, and answers
 * the condition it builds, or everything that is wrong with it. An error of
 * the callback's own is thrown on, unless a finding explains it.
 */
export function recordCondition(state: JsonSchemaPart, callback: WorkflowConditionCallback<unknown>): RecordedCondition {
  const start = (run: ConditionRun): unknown => callback(new StateReferences(run).state(state) as never);
  const run = new ConditionRun(null);
  let returned: unknown;
  try {
    returned = start(run);
  } catch (error) {
    if (run.findings.length === 0) {
      throw error;
    }
  }
  if (run.findings.length > 0) {
    return { kind: 'refused', findings: run.findings };
  }
  if (!isWorkflowCondition(returned)) {
    return { kind: 'refused', findings: [{ kind: 'returned', type: describeNoCondition(returned) }] };
  }
  const kept = new Set(comparisonsOf(returned.node));
  const repeat = (withheld: number): ConditionRun => {
    const repeated = new ConditionRun(withheld);
    try {
      start(repeated);
    } catch {
      // `false` has no .and(...): the comparisons made before that call are what counts.
    }
    return repeated;
  };
  if (run.comparisons.some((comparison) => !kept.has(comparison)) || branchesOnConditions(run, repeat)) {
    return { kind: 'refused', findings: [{ kind: 'dropped' }] };
  }
  return { kind: 'recorded', node: returned.node };
}

/**
 * Runs a callback that names one field, such as `s => s.subject`, against a
 * stand-in for the state. The stand-in of a field is an object, so `a ?? b`
 * answers `a` and says nothing of `b`: the callback runs again without the
 * field, and one that answers something then falls back from the field.
 */
export function recordField(state: JsonSchemaPart, callback: (state: never) => unknown): RecordedField {
  const run = new ConditionRun(null);
  const references = new StateReferences(run);
  let returned: unknown;
  try {
    returned = callback(references.state(state) as never);
  } catch (error) {
    if (run.findings.length === 0) {
      throw error;
    }
    return NO_FIELD;
  }
  const field = references.fieldOf(returned);
  if (field !== null) {
    return withoutFallback(field, state, callback);
  }
  const undeclared = references.undeclaredPathOf(returned);
  return undeclared === null ? NO_FIELD : { kind: 'undeclared', path: undeclared };
}

function withoutFallback(field: StateField, state: JsonSchemaPart, callback: (state: never) => unknown): RecordedField {
  const references = new StateReferences(new ConditionRun(null), field.path);
  try {
    return callback(references.state(state) as never) === undefined ? { kind: 'field', ...field } : { kind: 'fallback', path: field.path };
  } catch {
    // The callback does something with the field beside naming it.
    return NO_FIELD;
  }
}
