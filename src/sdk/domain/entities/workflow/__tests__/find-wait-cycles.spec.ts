import { describe, expect, it } from 'vitest';

import type { WorkflowGraphRoute, WorkflowGraphStep } from '../check-workflow-graph';
import { type WaitKind, findWaitCycles } from '../find-wait-cycles';

type Steps = Readonly<Record<string, readonly string[]>>;

function waitKindOf(key: string): WaitKind | null {
  if (key.startsWith('for')) {
    return 'duration';
  }
  return key.startsWith('until') ? 'until' : null;
}

/**
 * The steps whose key begins with `for` wait for a duration, those with
 * `until` for a time of the state, and those with `loop` are loops. A target
 * with a leading `!` is taken after a failure.
 */
function cyclesOf(steps: Steps): readonly string[] {
  const routeTo = (target: string): WorkflowGraphRoute => ({ on: target.startsWith('!') ? 'failure' : 'success', isConditional: false, target: target === 'end' ? null : target.replace('!', '') });
  const graph: readonly WorkflowGraphStep[] = Object.entries(steps).map(([key, targets]) => ({ key, needs: [], writes: [], routes: targets.map(routeTo) }));
  const waits = new Map(Object.keys(steps).flatMap((key) => {
    const kind = waitKindOf(key);
    return kind === null ? [] : [[key, kind] as const];
  }));
  return findWaitCycles({ steps: graph }, { waits, loops: new Set(Object.keys(steps).filter((key) => key.startsWith('loop'))) });
}

const onlyWaits = (path: string): string => `The waits ${path} follow each other without end. Put a step that runs a task between them.`;
const emptyLists = (path: string): string =>
  `The steps ${path} can follow each other without end when their lists are empty. Put a step that runs a task for no list, or a wait with a duration, between them.`;

describe('findWaitCycles', () => {
  it('names a circle of waits once, from its first step, whatever they wait for', () => {
    expect(cyclesOf({ forA: ['untilB', 'end'], untilB: ['forC'], forC: ['forA', 'end'] })).toEqual([onlyWaits('forA → untilB → forC → forA')]);
  });

  it('names a wait that leads to itself', () => {
    expect(cyclesOf({ forA: ['forA', 'end'] })).toEqual([onlyWaits('forA → forA')]);
  });

  it('names waits until a time that a failure leads round, because the time stays as wrong as it is', () => {
    expect(cyclesOf({ untilA: ['end', '!untilA'] })).toEqual([onlyWaits('untilA (failed) → untilA')]);
    expect(cyclesOf({ untilA: ['end', '!untilB'], untilB: ['untilA'] })).toEqual([onlyWaits('untilA (failed) → untilB → untilA')]);
    expect(cyclesOf({ untilA: ['untilB'], untilB: ['end', '!untilA'] })).toEqual([onlyWaits('untilA → untilB (failed) → untilA')]);
  });

  it('names a circle of loops and waits until a time, which goes round at once when the lists are empty and the time has passed', () => {
    expect(cyclesOf({ loopA: ['untilB'], untilB: ['loopC'], loopC: ['loopA', 'end'] })).toEqual([emptyLists('untilB → loopC → loopA → untilB')]);
    expect(cyclesOf({ loopA: ['untilB', 'end'], untilB: ['end', '!loopA'] })).toEqual([emptyLists('untilB (failed) → loopA → untilB')]);
  });

  it('names each of two circles, once', () => {
    expect(cyclesOf({ forA: ['forA', 'untilB'], untilB: ['loopC', 'end'], loopC: ['untilB'] })).toEqual([onlyWaits('forA → forA'), emptyLists('untilB → loopC → untilB')]);
    expect(cyclesOf({ untilA: ['untilB'], untilB: ['untilA', 'end', '!untilA'] })).toEqual([onlyWaits('untilA → untilB → untilA')]);
  });

  it.each<[string, Steps]>([
    ['a step with a task is on the circle', { forA: ['work'], work: ['forA', 'end'] }],
    ['a loop and a wait with a duration follow each other, which is slow', { loopA: ['forB'], forB: ['loopA', 'end'] }],
    ['such a wait is on a circle with a loop and a time', { loopA: ['untilB'], untilB: ['forC'], forC: ['loopA', 'end'] }],
    ['such a wait follows a failure, which is how to wait for more than 365 days', { untilA: ['end', '!forB'], forB: ['untilA'] }],
    ['a wait with a duration has a row for a failure it cannot have', { forA: ['end', '!untilB'], untilB: ['forA'] }],
    ['only loops follow each other, which another check names', { loopA: ['loopB'], loopB: ['loopA', 'end'] }],
    ['the way round begins with the failure of a loop, whose task has run', { loopA: ['end', '!untilB'], untilB: ['loopA'] }],
    ['the waits end', { forA: ['untilB'], untilB: ['end'] }],
  ])('finds none when %s', (_, steps) => {
    expect(cyclesOf(steps)).toEqual([]);
  });
});
