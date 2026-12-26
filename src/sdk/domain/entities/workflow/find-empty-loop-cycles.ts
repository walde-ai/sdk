import type { WorkflowGraph } from './check-workflow-graph';
import { shortestCircles } from './shortest-circles';

/**
 * Finds loops that follow each other in a circle without another step between
 * them. When their lists are empty nothing runs and nothing changes the state,
 * so a run would go round for ever. It answers the shortest circle through
 * each loop that no message before it names, in the order of the steps.
 */
export function findEmptyLoopCycles(graph: Pick<WorkflowGraph, 'steps'>, loops: ReadonlySet<string>): readonly string[] {
  return shortestCircles(graph, { through: loops, follows: (_step, { on, target }) => on === 'success' && target !== null && loops.has(target) }).map(({ path }) =>
    `The loops ${path} can follow each other without end when their lists are empty. Put a step that runs a task for no list, or a wait with a duration, between them.`);
}
