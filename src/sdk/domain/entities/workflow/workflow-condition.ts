/** The values a condition compares a field of the state with. */
export type WorkflowConditionValue = string | number | boolean;

export type WorkflowComparisonOperator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte';

/** The fields that lead from the state to a value: `['customer', 'tier']` is `s.customer.tier`. */
export type WorkflowConditionPath = readonly string[];

/**
 * A condition as a definition holds it: a small tree of data that the engine
 * evaluates against the state. An absent or null value satisfies only the
 * operator `ne`, has the length 0, and is `empty`.
 */
export type WorkflowConditionNode =
  | { readonly kind: 'always' }
  | { readonly kind: 'compare'; readonly path: WorkflowConditionPath; readonly operator: WorkflowComparisonOperator; readonly value: WorkflowConditionValue }
  | { readonly kind: 'length'; readonly path: WorkflowConditionPath; readonly operator: WorkflowComparisonOperator; readonly value: number }
  | { readonly kind: 'empty'; readonly path: WorkflowConditionPath }
  | { readonly kind: 'notEmpty'; readonly path: WorkflowConditionPath }
  | { readonly kind: 'and'; readonly conditions: readonly WorkflowConditionNode[] }
  | { readonly kind: 'or'; readonly conditions: readonly WorkflowConditionNode[] };

/** The brand of a condition, a registered symbol: any copy of the SDK recognizes it. */
export const WORKFLOW_CONDITION_BRAND: unique symbol = Symbol.for('walde.workflow.condition');

/** The key under which the reference to a field answers its path, so a message can name a field used as a value. */
export const WORKFLOW_REFERENCE_PATH: unique symbol = Symbol.for('walde.workflow.reference.path');

/** What a method of a field returns. JavaScript's `&&` and `||` keep only one of two conditions; `.and` and `.or` keep both. */
export interface WorkflowCondition {
  readonly [WORKFLOW_CONDITION_BRAND]: true;
  readonly node: WorkflowConditionNode;
  /** Holds when this condition and every other one hold. */
  and(...conditions: readonly WorkflowCondition[]): WorkflowCondition;
  /** Holds when this condition or one of the others holds. */
  or(...conditions: readonly WorkflowCondition[]): WorkflowCondition;
}

type IsAny<T> = 0 extends 1 & T ? true : false;

/** `string` for a literal string and `number` for a literal number: an order is not limited to the values of an enum. */
type Ordered<T> = T extends string ? string : T extends number ? number : never;

interface EqualityMethods<T> {
  equals(value: T): WorkflowCondition;
  /** Also holds when the field is absent or null. */
  notEquals(value: T): WorkflowCondition;
}

interface OrderMethods<T> {
  greaterThan(value: T): WorkflowCondition;
  greaterThanOrEqual(value: T): WorkflowCondition;
  lessThan(value: T): WorkflowCondition;
  lessThanOrEqual(value: T): WorkflowCondition;
}

interface EmptinessMethods {
  /** Holds when the field is absent, null, `""`, `[]` or `{}`. */
  isEmpty(): WorkflowCondition;
  isNotEmpty(): WorkflowCondition;
}

interface LengthMember {
  /** The length of the string or list, 0 when the field is absent or null. */
  readonly length: EqualityMethods<number> & OrderMethods<number>;
}

/** The fields an object declares by name, without those of a record. */
type DeclaredKeys<T> = keyof { [K in keyof T as string extends K ? never : number extends K ? never : K]: true };

/** The fields every type of a union declares, each with the union of its types. */
type FieldReferences<T> = { readonly [K in Extract<keyof T, string>]: WorkflowFieldReference<T[K]> };

type ValueReference<T> =
  // A field of an object hides the method of the same name.
  & Omit<EmptinessMethods, [T] extends [readonly unknown[]] ? never : [T] extends [object] ? DeclaredKeys<T> : never>
  & ([T] extends [string | number | boolean] ? EqualityMethods<T> : unknown)
  & ([T] extends [string | number] ? OrderMethods<Ordered<T>> : unknown)
  & ([T] extends [string | readonly unknown[]] ? LengthMember : unknown)
  & ([T] extends [readonly unknown[]] ? unknown : [T] extends [object] ? FieldReferences<T> : unknown);

/** What `s.<field>` offers for the type of the field; the type `any` or `unknown` offers everything, unchecked. */
export type WorkflowFieldReference<T> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  IsAny<T> extends true ? any : unknown extends T ? any : ValueReference<NonNullable<T>>;

/**
 * The state as the callback of `when` receives it: its fields, optional ones
 * included, each with the comparisons its type offers. It holds no value: the
 * callback runs once, at the push, and records what it compares.
 */
export type WorkflowStateReference<TState> =
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  IsAny<TState> extends true ? any : unknown extends TState ? any : FieldReferences<TState>;

/** The callback of `when`. */
export type WorkflowConditionCallback<TState> = (state: WorkflowStateReference<TState>) => WorkflowCondition;

/** Builds the condition around a node. The recorder of a workflow passes its own, to follow what a callback builds. */
export type WorkflowConditionFactory = (node: WorkflowConditionNode) => WorkflowCondition;

export function isWorkflowCondition(value: unknown): value is WorkflowCondition {
  return typeof value === 'object' && value !== null
    && (value as Record<symbol, unknown>)[WORKFLOW_CONDITION_BRAND] === true;
}

/** What a callback returned or passed on in place of a condition, in the words of a message. */
export function describeNoCondition(value: unknown): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value !== 'object' && typeof value !== 'function') {
    return typeof value;
  }
  const path = (value as Record<symbol, unknown>)[WORKFLOW_REFERENCE_PATH];
  if (typeof path === 'string') {
    return `the field "${path}"`;
  }
  return Array.isArray(value) ? 'array' : typeof value;
}

/** The nodes of several conditions as one list, without a list of the same kind inside it. */
function combine(kind: 'and' | 'or', conditions: readonly unknown[]): WorkflowConditionNode {
  const nodes = conditions.flatMap((condition) => {
    if (!isWorkflowCondition(condition)) {
      throw new TypeError(`.${kind}(...) takes comparisons such as s.<field>.equals(...); it received ${describeNoCondition(condition)}`);
    }
    return condition.node.kind === kind ? condition.node.conditions : [condition.node];
  });
  return { kind, conditions: Object.freeze(nodes) };
}

/** The condition of one node, frozen as the node is. */
export function conditionOf(node: WorkflowConditionNode, create: WorkflowConditionFactory = conditionOf): WorkflowCondition {
  const condition: WorkflowCondition = {
    [WORKFLOW_CONDITION_BRAND]: true,
    node: Object.freeze(node),
    and: (...others) => (others.length === 0 ? condition : create(combine('and', [condition, ...others]))),
    or: (...others) => (others.length === 0 ? condition : create(combine('or', [condition, ...others]))),
  };
  return Object.freeze(condition);
}
