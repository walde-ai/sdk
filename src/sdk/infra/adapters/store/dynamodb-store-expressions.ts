import type { StoreConditionNode, StoreSortKeyRangeNode } from '@/sdk/domain/entities/store-condition';
import type { StoreAddValue, StoreAttributes } from '@/sdk/domain/entities/store-definition';

const COMPARISON_SYMBOLS = Object.freeze({
  eq: '=',
  ne: '<>',
  gt: '>',
  gte: '>=',
  lt: '<',
  lte: '<=',
});

/**
 * The placeholders of one DynamoDB request. Every attribute name becomes a
 * `#n<i>` and every value a `:v<i>`, so a DynamoDB reserved word never
 * breaks a call and no value is ever spliced into an expression.
 */
export class DynamoDBExpressionNames {
  private readonly names = new Map<string, string>();
  private readonly values: Record<string, unknown> = {};
  private valueCount = 0;

  name(attribute: string): string {
    let placeholder = this.names.get(attribute);
    if (placeholder === undefined) {
      placeholder = `#n${this.names.size}`;
      this.names.set(attribute, placeholder);
    }
    return placeholder;
  }

  value(value: unknown): string {
    const placeholder = `:v${this.valueCount}`;
    this.valueCount += 1;
    this.values[placeholder] = value;
    return placeholder;
  }

  /** The `ExpressionAttributeNames` and `ExpressionAttributeValues` of the request, each omitted when empty. */
  attributes(): { ExpressionAttributeNames?: Record<string, string>; ExpressionAttributeValues?: Record<string, unknown> } {
    const result: { ExpressionAttributeNames?: Record<string, string>; ExpressionAttributeValues?: Record<string, unknown> } = {};
    if (this.names.size > 0) {
      result.ExpressionAttributeNames = Object.fromEntries([...this.names.entries()].map(([attribute, placeholder]) => [placeholder, attribute]));
    }
    if (this.valueCount > 0) {
      result.ExpressionAttributeValues = { ...this.values };
    }
    return result;
  }
}

/** A `ConditionExpression` for a condition data tree. */
export function conditionExpression(node: StoreConditionNode, names: DynamoDBExpressionNames): string {
  switch (node.kind) {
    case 'exists':
      return `attribute_exists(${names.name(node.attribute)})`;
    case 'notExists':
      return `attribute_not_exists(${names.name(node.attribute)})`;
    case 'compare':
      return `${names.name(node.attribute)} ${COMPARISON_SYMBOLS[node.operator]} ${names.value(node.value)}`;
    case 'beginsWith':
      return `begins_with(${names.name(node.attribute)}, ${names.value(node.value)})`;
    case 'and':
      return node.conditions.map((condition) => `(${conditionExpression(condition, names)})`).join(' AND ');
  }
}

/** The `UpdateExpression` that sets and adds the attributes of an update. */
export function updateExpression(set: StoreAttributes, add: Readonly<Record<string, StoreAddValue>>, names: DynamoDBExpressionNames): string {
  const clauses: string[] = [];
  const setParts = Object.entries(set)
    .filter(([, value]) => value !== undefined)
    .map(([attribute, value]) => `${names.name(attribute)} = ${names.value(value)}`);
  if (setParts.length > 0) {
    clauses.push(`SET ${setParts.join(', ')}`);
  }
  const addParts = Object.entries(add).map(([attribute, value]) => `${names.name(attribute)} ${names.value(value)}`);
  if (addParts.length > 0) {
    clauses.push(`ADD ${addParts.join(', ')}`);
  }
  return clauses.join(' ');
}

/** The `KeyConditionExpression` of a query of one partition, within an optional sort-key range. */
export function keyConditionExpression(
  partitionKey: string,
  partitionValue: string,
  sortKey: string | null,
  range: StoreSortKeyRangeNode | undefined,
  names: DynamoDBExpressionNames,
): string {
  const partition = `${names.name(partitionKey)} = ${names.value(partitionValue)}`;
  if (range === undefined || sortKey === null) {
    return partition;
  }
  const sort = names.name(sortKey);
  switch (range.kind) {
    case 'compare':
      return `${partition} AND ${sort} ${COMPARISON_SYMBOLS[range.operator]} ${names.value(range.value)}`;
    case 'between':
      return `${partition} AND ${sort} BETWEEN ${names.value(range.low)} AND ${names.value(range.high)}`;
    case 'beginsWith':
      return `${partition} AND begins_with(${sort}, ${names.value(range.prefix)})`;
  }
}
