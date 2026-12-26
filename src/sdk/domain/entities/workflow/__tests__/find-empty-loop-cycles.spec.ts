import { describe, expect, it } from 'vitest';

import type { WorkflowGraphRoute, WorkflowGraphStep } from '../check-workflow-graph';
import { findEmptyLoopCycles } from '../find-empty-loop-cycles';

/** The steps whose key begins with `loop` are loops. A target with a leading `!` is taken after a failure. */
function cyclesOf(steps: Readonly<Record<string, readonly string[]>>): readonly string[] {
  const routeTo = (target: string): WorkflowGraphRoute => ({ on: target.startsWith('!') ? 'failure' : 'success', isConditional: false, target: target === 'end' ? null : target.replace('!', '') });
  const graph: readonly WorkflowGraphStep[] = Object.entries(steps).map(([key, targets]) => ({ key, needs: [], writes: [], routes: targets.map(routeTo) }));
  return findEmptyLoopCycles({ steps: graph }, new Set(Object.keys(steps).filter((key) => key.startsWith('loop'))));
}

const message = (path: string): string => `The loops ${path} can follow each other without end when their lists are empty. Put a step that runs a task for no list, or a wait with a duration, between them.`;

describe('findEmptyLoopCycles', () => {
  it('names a circle of loops once, from its first step', () => {
    expect(cyclesOf({ loopA: ['loopB', 'end'], loopB: ['loopC'], loopC: ['loopA', 'end'] })).toEqual([message('loopA → loopB → loopC → loopA')]);
  });

  it('names a loop that leads to itself', () => {
    expect(cyclesOf({ loopA: ['loopA', 'end'] })).toEqual([message('loopA → loopA')]);
  });

  it('names the shortest way round, and a longer one for a loop that is not on it', () => {
    expect(cyclesOf({ loopA: ['loopB', 'loopC'], loopB: ['loopC'], loopC: ['loopA', 'end'] })).toEqual([
      message('loopA → loopC → loopA'), message('loopB → loopC → loopA → loopB'),
    ]);
  });

  it('names each of two circles', () => {
    expect(cyclesOf({ loopA: ['loopA', 'loopB'], loopB: ['loopC', 'end'], loopC: ['loopB'] })).toEqual([message('loopA → loopA'), message('loopB → loopC → loopB')]);
  });

  it.each<[string, Readonly<Record<string, readonly string[]>>]>([
    ['another step stands in it', { loopA: ['loopB'], loopB: ['work'], work: ['loopA', 'end'] }],
    ['only a failure closes it, which needs an item', { loopA: ['loopB'], loopB: ['!loopA', 'end'] }],
    ['the loops come one after another', { loopA: ['loopB'], loopB: ['loopC'], loopC: ['end'] }],
    ['a loop leads into it and has no part in it', { loopA: ['work'], work: ['other'], other: ['work', 'end'] }],
  ])('finds none when %s', (_, steps) => {
    expect(cyclesOf(steps)).toEqual([]);
  });
});
