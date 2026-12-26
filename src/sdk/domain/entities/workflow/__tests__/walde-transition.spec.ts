import { describe, expect, it, vi } from 'vitest';

import { WORKFLOW_TRANSITION_BRAND, WaldeTransition, isWaldeTransition } from '../walde-transition';
import { WaldeStep } from '../walde-step';

class AnyTask {
  readonly inputSchema = { '~standard': {} } as never;
  readonly outputSchema = { '~standard': {} } as never;
}

const first = WaldeStep.of(AnyTask);
const second = WaldeStep.of(AnyTask);

describe('WaldeTransition', () => {
  it('names the first step', () => {
    const start = WaldeTransition.start(first);

    expect(start).toMatchObject({ kind: 'start', on: null, from: [], target: { kind: 'step', step: first }, condition: null });
    expect(start.target).toHaveProperty('step', first);
  });

  it('takes a wait wherever it takes a step', () => {
    const wait = WaldeStep.wait('2d');

    expect(WaldeTransition.start(wait).target).toEqual({ kind: 'step', step: wait });
    expect(WaldeTransition.from(first, wait).to(wait)).toMatchObject({ from: [first, wait], target: { kind: 'step', step: wait } });
    expect(WaldeTransition.from(wait).onFailure().toEnd()).toMatchObject({ on: 'failure', from: [wait] });
  });

  it('answers a complete row for to and toEnd, which is the fallback', () => {
    const row = WaldeTransition.from(first, second).to(second);
    const end = WaldeTransition.from(second).toEnd();

    expect(row).toMatchObject({ kind: 'row', on: 'success', condition: null });
    expect(row.from).toEqual([first, second]);
    expect(row.target).toEqual({ kind: 'step', step: second });
    expect(end.target).toEqual({ kind: 'end' });
  });

  it('answers a complete row for toEscalate, which keeps the reason and takes a condition', () => {
    const condition = vi.fn();
    const row = WaldeTransition.from(first, second).toEscalate('A person must take over');
    const conditional = row.when(condition);

    expect(row).toMatchObject({ kind: 'row', condition: null });
    expect(row.from).toEqual([first, second]);
    expect(row.target).toEqual({ kind: 'escalate', reason: 'A person must take over' });
    expect(conditional.condition).toBe(condition);
    expect(conditional.target).toEqual(row.target);
    for (const transition of [row, conditional]) {
      expect(Object.isFrozen(transition)).toBe(true);
      expect(Object.isFrozen(transition.target)).toBe(true);
      expect(isWaldeTransition(transition)).toBe(true);
    }
  });

  it.each([
    ['onFailure', 'row', 'failure', [first, second], WaldeTransition.from(first, second).onFailure()],
    ['onTimeout', 'row', 'timeout', [first, second], WaldeTransition.from(first, second).onTimeout()],
    ['fromAny().onFailure', 'any-row', 'failure', [], WaldeTransition.fromAny().onFailure()],
  ] as const)('answers rows for %s that lead to a step or to either end, with and without a condition', (_name, kind, on, from, targets) => {
    const condition = vi.fn();
    const rows = [targets.to(second), targets.toEnd(), targets.toEscalate('A person must take over')];

    expect(rows.map(({ target }) => target.kind)).toEqual(['step', 'end', 'escalate']);
    for (const row of rows) {
      const conditional = row.when(condition);
      expect(row).toMatchObject({ kind, on, condition: null });
      expect(conditional).toMatchObject({ kind, on, condition });
      for (const transition of [row, conditional]) {
        expect([transition.from, transition.target]).toEqual([from, row.target]);
        expect([Object.isFrozen(transition), isWaldeTransition(transition)]).toEqual([true, true]);
      }
    }
  });

  it('keeps the callback of when, and leaves the row it is called on as it was', () => {
    const condition = vi.fn();
    const row = WaldeTransition.from(first).to(second);
    const conditional = row.when(condition);

    expect(conditional).toMatchObject({ kind: 'row', target: { kind: 'step' } });
    expect(conditional.condition).toBe(condition);
    expect(condition).not.toHaveBeenCalled();
    expect(row.condition).toBeNull();
    expect(conditional).not.toHaveProperty('when');
  });

  it('answers frozen, branded values, which another copy of the SDK recognizes', async () => {
    vi.resetModules();
    const other = await import('../walde-transition');
    const row = WaldeTransition.from(first).to(second);

    for (const transition of [WaldeTransition.start(first), row, row.when(vi.fn()), other.WaldeTransition.start(first)]) {
      expect(Object.isFrozen(transition)).toBe(true);
      expect(Object.isFrozen(transition.from)).toBe(true);
      expect(Object.isFrozen(transition.target)).toBe(true);
      expect(transition[WORKFLOW_TRANSITION_BRAND]).toBe(true);
      expect(isWaldeTransition(transition)).toBe(true);
    }
    expect(isWaldeTransition(WaldeTransition.from(first))).toBe(false);
    expect(isWaldeTransition(undefined)).toBe(false);
  });
});
