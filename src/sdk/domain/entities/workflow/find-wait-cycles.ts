import type { WorkflowGraph } from './check-workflow-graph';
import { shortestCircles } from './shortest-circles';

/** What a wait ends with: the time since its start, or a time of the state. */
export type WaitKind = 'duration' | 'until';

export interface StepsWithoutTask {
  /** The waits, by the keys of their steps. */
  readonly waits: ReadonlyMap<string, WaitKind>;
  /** The keys of the loops, which run nothing when their list is empty. */
  readonly loops: ReadonlySet<string>;
}

const onlyWaits = (path: string): string => `The waits ${path} follow each other without end. Put a step that runs a task between them.`;

/**
 * Finds circles that a run would never leave, because nothing on them changes
 * the state and so no condition can ever choose another way.
 *
 * The first kind holds nothing but waits. The second goes round at once and
 * not only for ever: a time that has passed ends a wait in the moment it
 * begins, a time that cannot be read fails it as fast, and a loop over an
 * empty list takes no time either. One wait with a duration makes such a
 * circle slow, so it is allowed: the limit of events ends it, and a time more
 * than 365 days ahead comes within reach.
 */
export function findWaitCycles(graph: Pick<WorkflowGraph, 'steps'>, { waits, loops }: StepsWithoutTask): readonly string[] {
  const endless = shortestCircles(graph, {
    through: new Set(waits.keys()),
    follows: (_step, { on, target }) => on === 'success' && target !== null && waits.has(target),
  });
  const named = new Set(endless.flatMap(({ keys }) => keys));
  const isInstant = (key: string): boolean => loops.has(key) || waits.get(key) === 'until';
  const instant = shortestCircles(graph, {
    through: new Set([...waits].filter(([key, kind]) => kind === 'until' && !named.has(key)).map(([key]) => key)),
    // A loop fails only after its task has run.
    follows: ({ key }, { on, target }) => target !== null && isInstant(target) && (on === 'success' || (on === 'failure' && waits.has(key))),
  });
  return [
    ...endless.map(({ path }) => onlyWaits(path)),
    ...instant.map(({ keys, path }) => (keys.some((key) => loops.has(key))
      ? `The steps ${path} can follow each other without end when their lists are empty. Put a step that runs a task for no list, or a wait with a duration, between them.`
      : onlyWaits(path))),
  ];
}
