import { type WorkflowGraph, type WorkflowGraphRoute, type WorkflowGraphStep, nameOnPath, pathTo, walk } from './check-workflow-graph';

export interface CircleSearch {
  /** The keys of the steps to look for a circle through. */
  readonly through: ReadonlySet<string>;
  /** Which routes of a step a circle may take. */
  readonly follows: (step: WorkflowGraphStep, route: WorkflowGraphRoute) => boolean;
}

/** Steps that lead back to the first of them. */
export interface WorkflowCircle {
  readonly keys: readonly string[];
  /** The way round for a message, with the first step at both ends. */
  readonly path: string;
}

/** Answers the shortest circle through each step that no circle before it holds, in the order of the steps. */
export function shortestCircles({ steps }: Pick<WorkflowGraph, 'steps'>, { through, follows }: CircleSearch): readonly WorkflowCircle[] {
  const byKey = new Map(steps.map((step) => [step.key, step]));
  const held = new Set<string>();
  return steps.map(({ key }) => key).filter((key) => through.has(key)).flatMap((start) => {
    if (held.has(start)) {
      return [];
    }
    const reached = walk({ start, steps }, follows);
    const wayBack = (key: string): WorkflowGraphRoute | undefined => {
      const step = byKey.get(key);
      return step?.routes.find((route) => route.target === start && follows(step, route));
    };
    // The walk goes breadth first, so the first step with a way back closes the shortest circle.
    const last = [...reached.keys()].find((key) => wayBack(key) !== undefined);
    if (last === undefined) {
      return [];
    }
    const keys = [last];
    for (let before = reached.get(last); before; before = reached.get(before.from)) {
      keys.unshift(before.from);
    }
    keys.forEach((key) => held.add(key));
    const path = [...pathTo(last, reached).slice(0, -1), nameOnPath(last, wayBack(last)!.on), start];
    return [{ keys, path: path.join(' → ') }];
  });
}
