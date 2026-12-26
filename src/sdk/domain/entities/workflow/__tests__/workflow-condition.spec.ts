import { describe, expect, it, vi } from 'vitest';

import { WORKFLOW_CONDITION_BRAND, type WorkflowConditionNode, conditionOf, isWorkflowCondition } from '../workflow-condition';

const order: WorkflowConditionNode = { kind: 'compare', path: ['category'], operator: 'eq', value: 'order' };
const large: WorkflowConditionNode = { kind: 'length', path: ['items'], operator: 'gt', value: 20 };
const known: WorkflowConditionNode = { kind: 'notEmpty', path: ['customer'] };

describe('conditionOf', () => {
  it('answers a frozen, branded value around its node', () => {
    const condition = conditionOf(order);

    expect(condition.node).toEqual(order);
    expect(condition[WORKFLOW_CONDITION_BRAND]).toBe(true);
    expect(Object.isFrozen(condition)).toBe(true);
    expect(Object.isFrozen(condition.node)).toBe(true);
  });

  it('combines conditions with and, and with or', () => {
    expect(conditionOf(order).and(conditionOf(large)).node).toEqual({ kind: 'and', conditions: [order, large] });
    expect(conditionOf(order).or(conditionOf(large), conditionOf(known)).node).toEqual({ kind: 'or', conditions: [order, large, known] });
  });

  it('keeps one list for a chain of the same operator, and nests the other', () => {
    expect(conditionOf(order).and(conditionOf(large)).and(conditionOf(known)).node).toEqual({ kind: 'and', conditions: [order, large, known] });
    expect(conditionOf(order).or(conditionOf(large)).and(conditionOf(known)).node)
      .toEqual({ kind: 'and', conditions: [{ kind: 'or', conditions: [order, large] }, known] });
  });

  it('is unchanged by a combination with nothing', () => {
    const condition = conditionOf(order);

    expect(condition.and()).toBe(condition);
    expect(condition.or()).toBe(condition);
  });

  it.each([
    [true, 'boolean'],
    [undefined, 'undefined'],
    [null, 'null'],
    [[conditionOf(order)], 'array'],
  ])('refuses to combine with %s', (value, type) => {
    expect(() => conditionOf(order).and(value as never))
      .toThrow(new TypeError(`.and(...) takes comparisons such as s.<field>.equals(...); it received ${type}`));
    expect(() => conditionOf(order).or(value as never))
      .toThrow(new TypeError(`.or(...) takes comparisons such as s.<field>.equals(...); it received ${type}`));
  });
});

describe('isWorkflowCondition', () => {
  it('recognizes a condition of another copy of the SDK', async () => {
    vi.resetModules();
    const other = await import('../workflow-condition');

    expect(other.conditionOf).not.toBe(conditionOf);
    expect(isWorkflowCondition(other.conditionOf(order))).toBe(true);
    expect(isWorkflowCondition({ node: order })).toBe(false);
    expect(isWorkflowCondition(true)).toBe(false);
  });
});
