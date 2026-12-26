import { describe, expect, it } from 'vitest';

import { type WorkflowGraph, type WorkflowGraphReport, type WorkflowGraphRoute, type WorkflowGraphStep, checkWorkflowGraph } from '../check-workflow-graph';

type StepShape = Partial<Omit<WorkflowGraphStep, 'key' | 'routes'>> & {
  /** Each target, `end` for the end. A leading `?` marks a row with a condition. */
  readonly to: readonly string[];
  readonly onFailure?: readonly string[];
  readonly onTimeout?: readonly string[];
};

function routesOn(on: WorkflowGraphRoute['on'], targets: readonly string[] = []): readonly WorkflowGraphRoute[] {
  return targets.map((target) => {
    const name = target.replace('?', '');
    return { on, isConditional: target.startsWith('?'), target: name === 'end' ? null : name };
  });
}

function graph(steps: Readonly<Record<string, StepShape>>, start: string | null = Object.keys(steps)[0], fromAny: readonly string[] = []): WorkflowGraph {
  return {
    start,
    steps: Object.entries(steps).map(([key, { to, onFailure, onTimeout, needs = [], writes = [], repeatsOnChange = false }]) => ({
      key,
      needs,
      writes,
      repeatsOnChange,
      routes: [...routesOn('success', to), ...routesOn('failure', onFailure), ...routesOn('timeout', onTimeout)],
    })),
    anyRoutes: routesOn('failure', fromAny),
  };
}

/** The report of a graph that nothing is wrong with. */
const CLEAN: WorkflowGraphReport = { problems: [], unreachable: [], followingAny: new Set() };

describe('checkWorkflowGraph', () => {
  it('finds nothing in a complete graph', () => {
    expect(checkWorkflowGraph(graph({
      a: { to: ['?b', 'c'], writes: ['x'] },
      b: { to: ['end'], needs: ['x'] },
      c: { to: ['end'] },
    }))).toEqual(CLEAN);
  });

  describe('a field that is not written on every path', () => {
    const problem = (key: string, field: string, path: string): string =>
      `The step "${key}" reads "${field}", which is optional in the state and not written on the path ${path}.`;

    it('names the shortest path that does not write it', () => {
      expect(checkWorkflowGraph(graph({
        a: { to: ['?writer', '?long', 'short'] },
        writer: { to: ['reader'], writes: ['x'] },
        long: { to: ['longer'] },
        longer: { to: ['reader'] },
        short: { to: ['reader'] },
        reader: { to: ['end'], needs: ['x'] },
      })).problems).toEqual([problem('reader', 'x', 'a → short → reader')]);
    });

    it('counts neither what the step writes itself nor what a later one does', () => {
      expect(checkWorkflowGraph(graph({
        reader: { to: ['later'], needs: ['x'], writes: ['x'] },
        later: { to: ['end'], writes: ['x'] },
      })).problems).toEqual([problem('reader', 'x', 'reader')]);
    });

    it('settles on a loop, in which the first round decides', () => {
      const loop = (firstWrites: readonly string[]): WorkflowGraph => graph({
        first: { to: ['draft'], writes: firstWrites },
        draft: { to: ['review'], needs: ['feedback'] },
        review: { to: ['?draft', 'end'], writes: ['feedback'] },
      });

      expect(checkWorkflowGraph(loop(['feedback'])).problems).toEqual([]);
      expect(checkWorkflowGraph(loop([])).problems).toEqual([problem('draft', 'feedback', 'first → draft')]);
    });

    it('takes a step whose output is not known to write everything', () => {
      expect(checkWorkflowGraph(graph({
        a: { to: ['reader'], writes: 'everything' },
        reader: { to: ['end'], needs: ['x'] },
      })).problems).toEqual([]);
    });

    it('is not looked for without a start, nor in a step nothing reaches', () => {
      const steps: Record<string, StepShape> = { a: { to: ['end'] }, reader: { to: ['end'], needs: ['x'] } };

      expect(checkWorkflowGraph(graph(steps, null))).toEqual(CLEAN);
      expect(checkWorkflowGraph(graph(steps))).toEqual({ ...CLEAN, unreachable: ['reader'] });
    });
  });

  it('asks for a last row without a condition, and only the last', () => {
    expect(checkWorkflowGraph(graph({
      early: { to: ['none', '?none'] },
      twice: { to: ['none', 'none'] },
      none: { to: ['?early', '?twice', '?end'] },
    })).problems).toEqual([
      'The step "early" has a transition without when(...) before its last one; the rows after it never match.',
      'The step "twice" has a transition without when(...) before its last one; the rows after it never match.',
      'The step "none" has no transition without when(...); a run stops there when no condition matches.',
    ]);
  });

  it('names each step of a circle with no way out, and a step with no row once', () => {
    expect(checkWorkflowGraph(graph({
      a: { to: ['?b', 'stuck'] },
      b: { to: ['c'] },
      c: { to: ['b'] },
      stuck: { to: [] },
    })).problems).toEqual([
      'The step "b" cannot reach an end. Give it a path to toEnd() or toEscalate(...).',
      'The step "c" cannot reach an end. Give it a path to toEnd() or toEscalate(...).',
      'The step "stuck" has no outgoing transition.',
    ]);
  });

  describe('the rows for a failure and for a timeout', () => {
    it('lead on without what the step itself writes, and the path says how it ended', () => {
      const reads = (rows: Partial<StepShape>, needs: readonly string[]): readonly string[] => checkWorkflowGraph(graph({
        first: { to: ['work'], writes: ['before'] },
        work: { to: ['end'], writes: ['result'], ...rows },
        next: { to: ['end'], needs },
      })).problems;
      const problem = (path: string): string => `The step "next" reads "result", which is optional in the state and not written on the path ${path}.`;

      expect(reads({ onFailure: ['next'] }, ['before'])).toEqual([]);
      expect(reads({ onFailure: ['next'] }, ['result'])).toEqual([problem('first → work (failed) → next')]);
      expect(reads({ onTimeout: ['next'] }, ['result'])).toEqual([problem('first → work (timed out) → next')]);
    });

    it('have a fallback of their own, for each step and for fromAny()', () => {
      expect(checkWorkflowGraph(graph({
        a: { to: ['end'], onFailure: ['b', '?b'], onTimeout: ['?b'] },
        b: { to: ['end'], onFailure: ['?end'], onTimeout: ['end', 'end'] },
      }, 'a', ['?b'])).problems).toEqual([
        'The step "a" has an onFailure() transition without when(...) before its last one; the rows after it never match.',
        'The step "a" has onTimeout() transitions that all have when(...); add one without it as the last.',
        'The step "b" has onFailure() transitions that all have when(...); add one without it as the last.',
        'The step "b" has an onTimeout() transition without when(...) before its last one; the rows after it never match.',
        'fromAny() has onFailure() transitions that all have when(...); add one without it as the last.',
      ]);
      expect(checkWorkflowGraph(graph({ a: { to: ['end'] } }, 'a', ['end', 'end'])).problems)
        .toEqual(['fromAny() has an onFailure() transition without when(...) before its last one; the rows after it never match.']);
    });

    it('do not lead a failure back to its own step', () => {
      expect(checkWorkflowGraph(graph({ a: { to: ['end'], onFailure: ['?a', 'end'], onTimeout: ['a'] } })).problems)
        .toEqual(['The step "a" leads to itself with onFailure(). Use .retry(...) to run it again.']);
    });

    it('count as a way to an end after a timeout, and not after a failure', () => {
      const circle = (rows: Partial<StepShape>, fromAny: readonly string[] = []): readonly string[] =>
        checkWorkflowGraph(graph({ a: { to: ['b'], ...rows }, b: { to: ['a'] } }, 'a', fromAny)).problems;
      const stuck = ['a', 'b'].map((key) => `The step "${key}" cannot reach an end. Give it a path to toEnd() or toEscalate(...).`);

      expect(circle({ onTimeout: ['end'] })).toEqual([]);
      expect(circle({ onFailure: ['end'] })).toEqual(stuck);
      expect(circle({}, ['end'])).toEqual(stuck);
    });

    it('do not stand for the row of a success', () => {
      expect(checkWorkflowGraph(graph({ a: { to: [], onFailure: ['end'] }, b: { to: [] } }, 'a', ['end'])).problems).toEqual([
        'The step "a" has transitions for its failure or timeout only; add one for its success.',
        'The step "b" has no outgoing transition.',
      ]);
    });
  });

  describe('the rows of fromAny()', () => {
    const following = (steps: Readonly<Record<string, StepShape>>, fromAny: readonly string[]): readonly string[] =>
      [...checkWorkflowGraph(graph(steps, undefined, fromAny)).followingAny];

    it('apply to every step the others reach, without a failure row of its own', () => {
      expect(following({
        first: { to: ['?own', 'slow'] },
        own: { to: ['end'], onFailure: ['fixed'] },
        slow: { to: ['end'], onTimeout: ['late'] },
        fixed: { to: ['end'] },
        late: { to: ['end'] },
        escalate: { to: ['end'] },
      }, ['escalate'])).toEqual(['first', 'slow', 'fixed', 'late']);
    });

    it('do not apply to their targets, though the normal flow uses one too, nor to what only they reach', () => {
      const steps = {
        first: { to: ['notify'] },
        notify: { to: ['end'] },
        escalate: { to: ['tell'] },
        tell: { to: ['end'] },
      };
      expect(following(steps, ['?notify', 'escalate'])).toEqual(['first']);
      expect(checkWorkflowGraph(graph(steps, undefined, ['?notify', 'escalate'])).unreachable).toEqual([]);
    });

    it('lead a step to a field that nothing wrote, as every other row does', () => {
      expect(checkWorkflowGraph(graph({
        first: { to: ['end'], writes: ['orderId'] },
        escalate: { to: ['end'], needs: ['orderId'] },
      }, 'first', ['escalate'])).problems)
        .toEqual(['The step "escalate" reads "orderId", which is optional in the state and not written on the path first (failed) → escalate.']);
    });
  });

  describe('the marks of steps that may run again for a changed request', () => {
    const MARK = { repeatsOnChange: true };
    const problemsOf = (steps: Parameters<typeof graph>[0], start?: string | null, fromAny?: readonly string[]): readonly string[] =>
      checkWorkflowGraph(graph(steps, start, fromAny)).problems;
    const unreached = (key: string): string => `The step "${key}" has .repeatOnChange(), but no way leads to it through steps that all have it.`;

    it('are sound where a way of marked steps leads, over the routes of every outcome', () => {
      expect(problemsOf({
        price: { to: ['lastCall'], onFailure: ['ask'], onTimeout: ['later'], ...MARK },
        lastCall: { to: ['order'], ...MARK },
        ask: { to: ['order'], ...MARK },
        later: { to: ['order'], ...MARK },
        order: { to: ['end'] },
      })).toEqual([]);
    });

    it('are sound behind a row of fromAny()', () => {
      expect(problemsOf({ price: { to: ['end'], ...MARK }, tell: { to: ['end'], ...MARK } }, 'price', ['tell'])).toEqual([]);
    });

    it('are refused behind a step without one, each by its name', () => {
      expect(problemsOf({
        price: { to: ['order'], ...MARK },
        order: { to: ['deliver'] },
        deliver: { to: ['thank'], ...MARK },
        thank: { to: ['end'], ...MARK },
      })).toEqual([unreached('deliver'), unreached('thank')]);
    });

    it('are sound when one of several ways leads only through marked steps', () => {
      expect(problemsOf({
        price: { to: ['?order', 'confirm'], ...MARK },
        order: { to: ['confirm'] },
        confirm: { to: ['end'], ...MARK },
      })).toEqual([]);
    });

    it('are refused all together when the start step has none', () => {
      expect(problemsOf({ price: { to: ['lastCall'] }, lastCall: { to: ['confirm'], ...MARK }, confirm: { to: ['end'], ...MARK } }))
        .toEqual(['The start step "price" has no .repeatOnChange(), so the marks of "lastCall", "confirm" have no effect.']);
    });

    it('wait for a start step', () => {
      expect(problemsOf({ price: { to: ['end'], ...MARK } }, null)).toEqual([]);
    });
  });
});
