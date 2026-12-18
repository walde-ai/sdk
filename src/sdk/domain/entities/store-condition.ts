/**
 * The values a condition compares an attribute with.
 */
export type StoreConditionValue = string | number | bigint | boolean;

/** The values an ordering comparison accepts: booleans have no order. */
export type StoreOrderedValue = string | number | bigint;

export type StoreComparisonOperator = 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte';

/**
 * A condition as it travels below the engine port: a small data tree, never
 * an expression string. Only the DynamoDB engine turns it into a
 * `ConditionExpression`, with a placeholder for every name and value; the
 * local engine evaluates it against the stored document.
 */
export type StoreConditionNode =
  | { readonly kind: 'exists'; readonly attribute: string }
  | { readonly kind: 'notExists'; readonly attribute: string }
  | { readonly kind: 'compare'; readonly attribute: string; readonly operator: StoreComparisonOperator; readonly value: StoreConditionValue }
  | { readonly kind: 'beginsWith'; readonly attribute: string; readonly value: string }
  | { readonly kind: 'and'; readonly conditions: readonly StoreConditionNode[] };

/**
 * A sort-key range as it travels below the engine port. The attribute is
 * not part of it: the engine knows the sort key of the table or index the
 * query reads.
 */
export type StoreSortKeyRangeNode =
  | { readonly kind: 'compare'; readonly operator: Exclude<StoreComparisonOperator, 'ne'>; readonly value: string }
  | { readonly kind: 'between'; readonly low: string; readonly high: string }
  | { readonly kind: 'beginsWith'; readonly prefix: string };

/**
 * `WaldeStoreCondition`, a condition on a stored document built from
 * `WaldeStore.where(attribute)`. Conditions combine with `.and(...)`; there
 * is no `or` and no `not`. A condition reads the document as it is stored,
 * without running `upgrade`. The instance is frozen.
 */
export class WaldeStoreCondition {
  constructor(public readonly node: StoreConditionNode) {
    Object.freeze(this);
  }

  /** Hold when this condition and every other one hold. */
  and(...others: readonly WaldeStoreCondition[]): WaldeStoreCondition {
    const conditions: StoreConditionNode[] = [];
    for (const condition of [this, ...others]) {
      if (!(condition instanceof WaldeStoreCondition)) {
        throw new TypeError('WaldeStoreCondition.and(...) takes conditions built from WaldeStore.where(attribute).');
      }
      if (condition.node.kind === 'and') {
        conditions.push(...condition.node.conditions);
      } else {
        conditions.push(condition.node);
      }
    }
    return new WaldeStoreCondition(Object.freeze({ kind: 'and', conditions: Object.freeze(conditions) }));
  }
}

function assertConditionValue(value: unknown, operator: string, ordered: boolean): void {
  const valid = typeof value === 'string'
    || (typeof value === 'number' && Number.isFinite(value))
    || typeof value === 'bigint'
    || (!ordered && typeof value === 'boolean');
  if (!valid) {
    throw new TypeError(
      `WaldeStore.where(...).${operator}(value) takes ${ordered ? 'a string, a finite number or a bigint' : 'a string, a finite number, a bigint or a boolean'}; received ${value === null ? 'null' : typeof value}.`,
    );
  }
}

/**
 * The operators of `WaldeStore.where(attribute)`: each answers a
 * `WaldeStoreCondition` on that attribute.
 */
export class WaldeStoreConditionBuilder {
  constructor(private readonly attribute: string) {
    if (typeof attribute !== 'string' || attribute.length === 0) {
      throw new TypeError('WaldeStore.where(attribute) takes the non-empty name of a top-level attribute.');
    }
    Object.freeze(this);
  }

  /** The attribute is present. */
  exists(): WaldeStoreCondition {
    return new WaldeStoreCondition(Object.freeze({ kind: 'exists', attribute: this.attribute }));
  }

  /** The attribute is absent; on a key attribute, the document does not exist. */
  notExists(): WaldeStoreCondition {
    return new WaldeStoreCondition(Object.freeze({ kind: 'notExists', attribute: this.attribute }));
  }

  eq(value: StoreConditionValue): WaldeStoreCondition {
    return this.compare('eq', value);
  }

  /** The attribute differs from the value; an absent attribute differs from every value. */
  ne(value: StoreConditionValue): WaldeStoreCondition {
    return this.compare('ne', value);
  }

  gt(value: StoreOrderedValue): WaldeStoreCondition {
    return this.compare('gt', value);
  }

  gte(value: StoreOrderedValue): WaldeStoreCondition {
    return this.compare('gte', value);
  }

  lt(value: StoreOrderedValue): WaldeStoreCondition {
    return this.compare('lt', value);
  }

  lte(value: StoreOrderedValue): WaldeStoreCondition {
    return this.compare('lte', value);
  }

  /** The attribute is a string starting with the prefix. */
  beginsWith(prefix: string): WaldeStoreCondition {
    if (typeof prefix !== 'string') {
      throw new TypeError(`WaldeStore.where(...).beginsWith(prefix) takes a string; received ${prefix === null ? 'null' : typeof prefix}.`);
    }
    return new WaldeStoreCondition(Object.freeze({ kind: 'beginsWith', attribute: this.attribute, value: prefix }));
  }

  private compare(operator: StoreComparisonOperator, value: StoreConditionValue): WaldeStoreCondition {
    assertConditionValue(value, operator, operator !== 'eq' && operator !== 'ne');
    return new WaldeStoreCondition(Object.freeze({ kind: 'compare', attribute: this.attribute, operator, value }));
  }
}

/**
 * `WaldeStoreSortKeyRange`, the range of sort-key values a query reads,
 * built from `WaldeStore.eq`, `between`, `beginsWith`, `gte`, `lte`, `gt`
 * and `lt`. Sort keys are strings and compare by their UTF-8 bytes.
 */
export class WaldeStoreSortKeyRange {
  constructor(public readonly node: StoreSortKeyRangeNode) {
    Object.freeze(this);
  }
}

function assertSortKeyValue(value: unknown, operator: string): asserts value is string {
  if (typeof value !== 'string') {
    throw new TypeError(`WaldeStore.${operator}(...) takes sort-key values, which are strings; received ${value === null ? 'null' : typeof value}.`);
  }
}

export function sortKeyCompare(operator: Exclude<StoreComparisonOperator, 'ne'>, value: string): WaldeStoreSortKeyRange {
  assertSortKeyValue(value, operator);
  return new WaldeStoreSortKeyRange(Object.freeze({ kind: 'compare', operator, value }));
}

export function sortKeyBetween(low: string, high: string): WaldeStoreSortKeyRange {
  assertSortKeyValue(low, 'between');
  assertSortKeyValue(high, 'between');
  return new WaldeStoreSortKeyRange(Object.freeze({ kind: 'between', low, high }));
}

export function sortKeyBeginsWith(prefix: string): WaldeStoreSortKeyRange {
  assertSortKeyValue(prefix, 'beginsWith');
  return new WaldeStoreSortKeyRange(Object.freeze({ kind: 'beginsWith', prefix }));
}
