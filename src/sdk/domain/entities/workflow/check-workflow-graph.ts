import { WALDE_TRANSITION_OUTCOMES, type WaldeTransitionOutcome } from './walde-transition';

export interface WorkflowGraphRoute {
  /** What must have ended the step. */
  readonly on: WaldeTransitionOutcome;
  readonly isConditional: boolean;
  /** The key of the next step, or null for an end of the run, of either kind. */
  readonly target: string | null;
}

export interface WorkflowGraphStep {
  readonly key: string;
  /** The fields the step cannot start without and the state may lack. */
  readonly needs: readonly string[];
  /** The fields the step always writes, or `everything` when its output is not known, so that nothing else is reported because of it. */
  readonly writes: readonly string[] | 'everything';
  /** Whether the step only waits. Absent for one that runs a task. */
  readonly isWait?: boolean;
  /** Whether the step may run again when a person changes their request. Absent for one that may not. */
  readonly repeatsOnChange?: boolean;
  readonly routes: readonly WorkflowGraphRoute[];
}

export interface WorkflowGraph {
  /** The key of the first step, or null when the workflow does not name one. */
  readonly start: string | null;
  /** Each with the routes of its own. */
  readonly steps: readonly WorkflowGraphStep[];
  /** The routes of `fromAny()`, for the failure of every step that has no such route of its own. */
  readonly anyRoutes: readonly WorkflowGraphRoute[];
}

export interface WorkflowGraphReport {
  /** What stops the push, as messages. */
  readonly problems: readonly string[];
  /** The keys of the steps no path from the start reaches. */
  readonly unreachable: readonly string[];
  /** The keys of the steps that the routes of `fromAny()` apply to. */
  readonly followingAny: ReadonlySet<string>;
}

/** Where a walk came from when it reached a step, and what ended the step there. */
interface Arrival {
  readonly from: string;
  readonly on: WaldeTransitionOutcome;
}

/** Each step a walk reached, with the shortest way to it; null for the start. */
type Arrivals = ReadonlyMap<string, Arrival | null>;

/** Walks from the start, breadth first. `follows` says which routes of a step the walk takes. */
export function walk(graph: Pick<WorkflowGraph, 'start' | 'steps'>, follows: (step: WorkflowGraphStep, route: WorkflowGraphRoute) => boolean): Arrivals {
  const before = new Map<string, Arrival | null>();
  if (graph.start === null) {
    return before;
  }
  const steps = new Map(graph.steps.map((step) => [step.key, step]));
  before.set(graph.start, null);
  // A Map visits what is added to it during the loop, so it is the queue too.
  for (const key of before.keys()) {
    const step = steps.get(key);
    if (step === undefined) {
      continue;
    }
    for (const route of step.routes) {
      if (route.target !== null && !before.has(route.target) && follows(step, route)) {
        before.set(route.target, { from: key, on: route.on });
      }
    }
  }
  return before;
}

/** What a path says of a step that did not succeed on it. */
const ENDING_ON_PATH: Readonly<Record<WaldeTransitionOutcome, string>> = Object.freeze({ success: '', failure: ' (failed)', timeout: ' (timed out)' });

/** A step as a path names it, with what ended it there. */
export function nameOnPath(key: string, on: WaldeTransitionOutcome): string {
  return `${key}${ENDING_ON_PATH[on]}`;
}

/** The keys on the shortest way to a step that a walk reached, itself included. */
export function pathTo(key: string, before: Arrivals): readonly string[] {
  const path = [key];
  for (let arrival = before.get(key) ?? null; arrival !== null; arrival = before.get(arrival.from) ?? null) {
    path.unshift(nameOnPath(arrival.from, arrival.on));
  }
  return path;
}

/**
 * The steps that the routes of `fromAny()` apply to: those that the routes of
 * the steps themselves reach, without the ones that route a failure of their
 * own and without the targets. A step that only `fromAny()` reaches is not
 * among them, so a failure there ends the run instead of coming back.
 */
function stepsFollowingAny(graph: WorkflowGraph): ReadonlySet<string> {
  const { steps, anyRoutes } = graph;
  const targets = new Set(anyRoutes.map(({ target }) => target));
  const reached = walk(graph, () => true);
  return new Set(anyRoutes.length === 0 ? [] : steps
    .filter(({ key, routes }) => reached.has(key) && !targets.has(key) && !routes.some(({ on }) => on === 'failure'))
    .map(({ key }) => key));
}

/** The steps with the rows of `fromAny()` that apply to them. */
export function withAnyRoutes({ steps, anyRoutes }: WorkflowGraph, followingAny: ReadonlySet<string>): readonly WorkflowGraphStep[] {
  return steps.map((step) => (followingAny.has(step.key) ? { ...step, routes: [...step.routes, ...anyRoutes] } : step));
}

/**
 * A field is written before a step on every path exactly when no path that
 * avoids its writers leads to the step. The walk that does not pass a writer
 * finds such a path, and the shortest one first; a loop ends it by itself. A
 * step that did not succeed has written nothing.
 */
function unwrittenFields(graph: Pick<WorkflowGraph, 'start' | 'steps'>): readonly string[] {
  const walks = new Map<string, Arrivals>();
  const walkWithout = (field: string): Arrivals => {
    const known = walks.get(field) ?? walk(graph, ({ writes }, { on }) => on !== 'success' || (writes !== 'everything' && !writes.includes(field)));
    walks.set(field, known);
    return known;
  };
  return graph.steps.flatMap(({ key, needs }) => needs.filter((field) => walkWithout(field).has(key)).map((field) =>
    `The step "${key}" reads "${field}", which is optional in the state and not written on the path ${pathTo(key, walkWithout(field)).join(' → ')}.`));
}

/** How the author writes the rows of an outcome that is not a success. */
const ROWS_ON: Readonly<Record<Exclude<WaldeTransitionOutcome, 'success'>, string>> = Object.freeze({ failure: 'onFailure()', timeout: 'onTimeout()' });

/** What is wrong with the fallback of the routes that one outcome of `from` takes, or nothing. */
function misplacedFallback({ from, on, routes }: { readonly from: string; readonly on: WaldeTransitionOutcome; readonly routes: readonly WorkflowGraphRoute[] }): readonly string[] {
  const fallback = routes.findIndex((route) => !route.isConditional);
  if (routes.length === 0 || fallback === routes.length - 1) {
    return [];
  }
  if (on === 'success') {
    return fallback === -1
      ? [`${from} has no transition without when(...); a run stops there when no condition matches.`]
      : [`${from} has a transition without when(...) before its last one; the rows after it never match.`];
  }
  return fallback === -1
    ? [`${from} has ${ROWS_ON[on]} transitions that all have when(...); add one without it as the last.`]
    : [`${from} has an ${ROWS_ON[on]} transition without when(...) before its last one; the rows after it never match.`];
}

function misplacedFallbacks({ steps, anyRoutes }: WorkflowGraph): readonly string[] {
  return [
    ...steps.flatMap(({ key, routes }) => WALDE_TRANSITION_OUTCOMES.flatMap((on) =>
      misplacedFallback({ from: `The step "${key}"`, on, routes: routes.filter((route) => route.on === on) }))),
    ...misplacedFallback({ from: 'fromAny()', on: 'failure', routes: anyRoutes }),
  ];
}

/** A step that follows its own failure would run again at once and without end. A wait has no retries to use instead, and `findWaitCycles` names it. */
function failuresToThemselves({ steps }: WorkflowGraph): readonly string[] {
  return steps.filter(({ key, isWait, routes }) => isWait !== true && routes.some(({ on, target }) => on === 'failure' && target === key))
    .map(({ key }) => `The step "${key}" leads to itself with onFailure(). Use .retry(...) to run it again.`);
}

/**
 * The steps from which an end can be reached without a failure, which
 * `fromAny()` could lead to an end from everywhere. A step without a row for
 * its success counts: it has a message of its own.
 */
function stepsWithAnEnd(graph: WorkflowGraph): ReadonlySet<string> {
  const ending = new Set(graph.steps.filter(({ routes }) => !routes.some(({ on }) => on === 'success')).map(({ key }) => key));
  let sizeBefore: number;
  do {
    sizeBefore = ending.size;
    for (const { key, routes } of graph.steps) {
      if (routes.some(({ on, target }) => on !== 'failure' && (target === null || ending.has(target)))) {
        ending.add(key);
      }
    }
  } while (ending.size > sizeBefore);
  return ending;
}

function stepsWithoutAWayOut(graph: WorkflowGraph): readonly string[] {
  const ending = stepsWithAnEnd(graph);
  return graph.steps.flatMap(({ key, routes }) => {
    if (routes.length === 0) {
      return [`The step "${key}" has no outgoing transition.`];
    }
    if (!routes.some(({ on }) => on === 'success')) {
      return [`The step "${key}" has transitions for its failure or timeout only; add one for its success.`];
    }
    return ending.has(key) ? [] : [`The step "${key}" cannot reach an end. Give it a path to toEnd() or toEscalate(...).`];
  });
}

/**
 * A change is accepted as long as only marked steps have started, so a mark
 * counts only where a way of marked steps leads. Without one on the start
 * step none counts, and that step is the one to name.
 */
function marksWithoutEffect({ start, steps }: Pick<WorkflowGraph, 'start' | 'steps'>): readonly string[] {
  const marked = steps.filter(({ repeatsOnChange }) => repeatsOnChange === true).map(({ key }) => key);
  if (start === null || marked.length === 0) {
    return [];
  }
  if (!marked.includes(start)) {
    return [`The start step "${start}" has no .repeatOnChange(), so the marks of ${marked.map((key) => `"${key}"`).join(', ')} have no effect.`];
  }
  const reached = walk({ start, steps }, ({ repeatsOnChange }) => repeatsOnChange === true);
  return marked.filter((key) => !reached.has(key))
    .map((key) => `The step "${key}" has .repeatOnChange(), but no way leads to it through steps that all have it.`);
}

/**
 * Checks how the steps of a workflow are connected: that a field is written
 * on every path before a step that needs it, that exactly the last row of
 * each step and outcome has no condition, that no step follows its own
 * failure, that every step can reach an end, and that every mark of
 * `repeatOnChange()` has an effect. It also says which steps the rows of
 * `fromAny()` apply to.
 */
export function checkWorkflowGraph(graph: WorkflowGraph): WorkflowGraphReport {
  const followingAny = stepsFollowingAny(graph);
  const complete = { start: graph.start, steps: withAnyRoutes(graph, followingAny) };
  const reached = walk(complete, () => true);
  return {
    problems: [...unwrittenFields(complete), ...misplacedFallbacks(graph), ...failuresToThemselves(graph), ...stepsWithoutAWayOut(graph), ...marksWithoutEffect(complete)],
    unreachable: graph.start === null ? [] : graph.steps.map(({ key }) => key).filter((key) => !reached.has(key)),
    followingAny,
  };
}
