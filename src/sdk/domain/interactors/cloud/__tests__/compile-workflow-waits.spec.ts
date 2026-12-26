import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeInput, type WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { WaldeStep, type WaldeStepClass, type WaldeWaitStep, type WaldeWorkflowStep } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow } from '@/sdk/domain/entities/workflow/walde-workflow';
import { WorkflowDefinitionReader } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import { CompileWorkflow, type WorkflowCompilation } from '../compile-workflow';

const FILE = '/work/shop/dev/cloud/src/workflows/remind-customer.ts';
const LABEL = 'The workflow "remind-customer"';
const TIME = z.iso.datetime({ offset: true });

function taskClass(input: unknown, output: unknown): WaldeStepClass<unknown, unknown> {
  return class {
    readonly inputSchema = input as WaldeInputSchema<unknown>;
    readonly outputSchema = output as WaldeInputSchema<unknown>;
  };
}

const Plan = taskClass(WaldeInput.none(), z.object({ pickupAt: TIME }));
const Remind = taskClass(z.object({ phone: z.string() }), z.object({}));
const TASKS = [{ taskClass: Plan, name: 'plan' }, { taskClass: Remind, name: 'remind' }];

const StateSchema = z.object({
  phone: z.string(),
  pickupAt: TIME.optional(),
  order: z.object({ readyAt: TIME, laterAt: TIME.optional() }),
  anyText: z.string(),
  count: z.number(),
  answer: z.string().nullable(),
  items: z.array(z.object({ sku: z.string() })),
  open: z.any(),
});

type Steps = Record<string, WaldeWorkflowStep>;

interface Parts {
  readonly steps: Steps;
  /** Without a table, the steps follow each other. */
  readonly transitions?: (steps: Steps) => readonly WaldeTransition[];
}

function compile({ steps, transitions }: Parts): WorkflowCompilation {
  class RemindCustomerWorkflow extends WaldeWorkflow<unknown> {
    static readonly stateSchema = StateSchema as WaldeInputSchema<unknown>;
    readonly steps = steps;

    transitions(all: Steps): readonly WaldeTransition[] {
      const placed = Object.values(all);
      return transitions?.(all) ?? [
        WaldeTransition.start(placed[0]),
        ...placed.map((step, index) => (index + 1 < placed.length ? WaldeTransition.from(step).to(placed[index + 1]) : WaldeTransition.from(step).toEnd())),
      ];
    }
  }
  const source = new WorkflowDefinitionReader().fromModule(() => ({ RemindCustomerWorkflow }), { filePath: FILE, projectTasks: TASKS, projectSteps: [], caseCategories: null });
  // What the push compiles has crossed a process boundary as JSON.
  return new CompileWorkflow().execute({ source: JSON.parse(JSON.stringify(source)), taskTimeouts: new Map() });
}

function compiled(parts: Parts): { readonly workflow: CompiledWorkflow; readonly warnings: readonly string[] } {
  const result = compile(parts);
  if (!result.ok) {
    throw new Error(result.refusal);
  }
  return result;
}

/** The problems of a refused workflow, each as its message without the bullet. */
function problemsOf(parts: Parts): readonly string[] {
  const result = compile(parts);
  if (result.ok) {
    throw new Error('The workflow compiles.');
  }
  return result.refusal.split('\n  - ').slice(1);
}

const problemsOfWait = (wait: WaldeWaitStep): readonly string[] => problemsOf({ steps: { pause: wait } });
const TO_END = { on: 'success', when: { kind: 'always' }, target: { kind: 'end' } };
const NOTHING = { reads: [], writes: [], forEach: null, timeoutSeconds: null, retry: { kind: 'none' }, repeatsOnChange: false };

describe('CompileWorkflow, a step that waits', () => {
  it('compiles what each waits for, and nothing else of a step', () => {
    const { workflow, warnings } = compiled({
      steps: { plan: WaldeStep.of(Plan), pickup: WaldeStep.waitUntil((s) => s.pickupAt), coolOff: WaldeStep.wait('2d'), remind: WaldeStep.of(Remind) },
      transitions: ({ plan, pickup, coolOff, remind }) => [
        WaldeTransition.start(plan), WaldeTransition.from(plan).to(pickup),
        WaldeTransition.from(pickup).to(coolOff), WaldeTransition.from(pickup).onFailure().toEscalate('No usable time'),
        WaldeTransition.from(coolOff).to(remind), WaldeTransition.from(remind).toEnd(),
      ],
    });

    expect(warnings).toEqual([]);
    expect(workflow.apiVersion).toBe('2027-01-10');
    expect(workflow.steps.slice(1, 3)).toEqual([
      {
        key: 'pickup', kind: 'wait', wait: { kind: 'until', path: ['pickupAt'] }, ...NOTHING,
        routes: [{ ...TO_END, target: { kind: 'step', key: 'coolOff' } }, { on: 'failure', when: { kind: 'always' }, target: { kind: 'escalate', reason: 'No usable time' } }],
      },
      { key: 'coolOff', kind: 'wait', wait: { kind: 'duration', seconds: 172_800 }, ...NOTHING, routes: [{ ...TO_END, target: { kind: 'step', key: 'remind' } }] },
    ]);
  });

  it('compiles a workflow of one wait, and a time inside an object', () => {
    const steps = [WaldeStep.wait('1s'), WaldeStep.wait('365d'), WaldeStep.waitUntil((s) => s.order.readyAt)].map((wait) => compiled({ steps: { pause: wait } }).workflow.steps);

    expect(steps).toEqual([{ kind: 'duration', seconds: 1 }, { kind: 'duration', seconds: 31_536_000 }, { kind: 'until', path: ['order', 'readyAt'] }]
      .map((wait) => [{ key: 'pause', kind: 'wait', wait, ...NOTHING, routes: [TO_END] }]));
  });

  it.each(['0s', '366d', '1.5d', '2 days', 5, undefined])('refuses the duration %j', (duration) => {
    const given = typeof duration === 'string' ? `"${duration}"` : String(duration);
    expect(problemsOfWait(WaldeStep.wait(duration as never))).toEqual([
      `The step "pause" waits for ${given}; a wait is a whole number followed by s, m, h or d, from 1 second to 365 days, such as '30m' or '2d'.`,
    ]);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  it.each<[string, (s: any) => unknown, string]>([
    ['returns no field', () => '2026-12-27T09:00:00Z', 'has a waitUntil that does not return a field of the state; return the field itself, such as s.pickupAt.'],
    ['returns a field or something else', (s) => s.pickupAt ?? '2026-12-27T09:00:00Z', 'has a waitUntil that does not return a field of the state; return the field itself, such as s.pickupAt.'],
    ['names a field that is not declared', (s) => s.order.collectAt, 'waits until "order.collectAt", which the state does not declare.'],
    ['names a number', (s) => s.count, 'waits until "count", which is number; use a string with a date, a time and an offset, such as z.iso.datetime({ offset: true }).'],
    ['names an optional field inside an object', (s) => s.order.laterAt, 'waits until "order.laterAt", and "laterAt" is optional there.'],
  ])('refuses a waitUntil that %s', (_, time, problem) => {
    expect(problemsOfWait(WaldeStep.waitUntil(time))).toEqual([`The step "pause" ${problem}`]);
  });

  it('refuses a text that can be null', () => {
    expect(problemsOfWait(WaldeStep.waitUntil((s) => s.answer))).toEqual([expect.stringMatching(/^The step "pause" waits until "answer", which is .*; use a string with a date/)]);
  });

  it('refuses a time that is optional in the state and not written on a path before', () => {
    expect(problemsOfWait(WaldeStep.waitUntil((s) => s.pickupAt))).toEqual(['The step "pause" reads "pickupAt", which is optional in the state and not written on the path pause.']);
  });

  it('writes nothing, so a field is not there because a run waited for it', () => {
    const problems = problemsOf({
      steps: { check: WaldeStep.of(Remind), first: WaldeStep.waitUntil((s) => s.pickupAt), second: WaldeStep.waitUntil((s) => s.pickupAt) },
    });
    expect(problems).toEqual([
      'The step "first" reads "pickupAt", which is optional in the state and not written on the path check → first.',
      'The step "second" reads "pickupAt", which is optional in the state and not written on the path check → first → second.',
    ]);
  });

  it('warns of a field that accepts any text, and of one whose type is open', () => {
    const { warnings } = compiled({ steps: { text: WaldeStep.waitUntil((s) => s.anyText), open: WaldeStep.waitUntil((s) => s.open) } });
    expect(warnings).toEqual([
      `${LABEL}: the step "text" waits until "anyText", which accepts any text. Declare it as z.iso.datetime({ offset: true }), so that a wrong time is refused when it is written.`,
      `${LABEL}: the type of "open" read by the step "open" could not be checked.`,
    ]);
  });

  it('refuses a row for a timeout, once, and leaves one of another step alone', () => {
    const steps = { pause: WaldeStep.wait('2d'), remind: WaldeStep.of(Remind) };
    expect(problemsOf({
      steps,
      transitions: ({ pause, remind }) => [
        WaldeTransition.start(pause), WaldeTransition.from(pause).to(remind),
        WaldeTransition.from(pause, remind).onTimeout().toEnd().when((s: any) => s.count.greaterThan(1)), WaldeTransition.from(pause, remind).onTimeout().toEnd(),
        WaldeTransition.from(remind).toEnd(),
      ],
    })).toEqual(['The step "pause" is a wait and has no timeout; remove its onTimeout() transition.']);
  });

  it('gives a wait the rows of fromAny(), as any step', () => {
    const { workflow } = compiled({
      steps: { pause: WaldeStep.waitUntil((s) => s.order.readyAt), remind: WaldeStep.of(Remind) },
      transitions: ({ pause, remind }) => [
        WaldeTransition.start(pause), WaldeTransition.from(pause).to(remind), WaldeTransition.from(remind).toEnd(), WaldeTransition.fromAny().onFailure().toEscalate('It failed'),
      ],
    });
    expect(workflow.steps.map(({ routes }) => routes.map(({ on }) => on))).toEqual([['success', 'failure'], ['success', 'failure']]);
  });

  describe('in a circle', () => {
    const waits = (path: string): string => `The waits ${path} follow each other without end. Put a step that runs a task between them.`;
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const often = (s: any) => s.count.greaterThan(3);
    const roundOf = ({ a, b }: Steps): readonly WaldeTransition[] => [
      WaldeTransition.start(a), WaldeTransition.from(a).to(b), WaldeTransition.from(b).toEnd().when(often), WaldeTransition.from(b).to(a),
    ];

    it('refuses one of waits alone, which no condition can ever end', () => {
      expect(problemsOf({ steps: { a: WaldeStep.wait('1h'), b: WaldeStep.waitUntil((s) => s.order.readyAt) }, transitions: roundOf })).toEqual([waits('a → b → a')]);
    });

    it('refuses one of a loop and a time that can have passed, and allows one with a duration', () => {
      const loop = WaldeStep.forEach((s) => s.items, taskClass(z.object({ sku: z.string() }), z.object({})));
      const Check = loop.task;
      TASKS.push({ taskClass: Check, name: 'check' });
      expect(problemsOf({ steps: { a: loop, b: WaldeStep.waitUntil((s) => s.order.readyAt) }, transitions: roundOf })).toEqual([
        'The steps b → a → b can follow each other without end when their lists are empty. Put a step that runs a task for no list, or a wait with a duration, between them.',
      ]);
      expect(compiled({ steps: { a: loop, b: WaldeStep.wait('1h') }, transitions: roundOf }).warnings).toEqual([]);
    });

    it('allows one with a task on it', () => {
      expect(compiled({ steps: { a: WaldeStep.of(Remind), b: WaldeStep.wait('1h') }, transitions: roundOf }).warnings).toEqual([]);
    });

    it('finds one that the rows of fromAny() close', () => {
      const until = () => WaldeStep.waitUntil((s) => s.order.readyAt);
      expect(problemsOf({
        steps: { a: until(), b: until() },
        transitions: ({ a, b }) => [WaldeTransition.start(a), WaldeTransition.from(a).toEnd(), WaldeTransition.from(b).to(a), WaldeTransition.fromAny().onFailure().to(b)],
      })).toEqual([waits('a (failed) → b → a')]);
    });

    it('says of a wait that follows its own failure what to do about it, and nothing of retries', () => {
      const problems = problemsOf({
        steps: { a: WaldeStep.waitUntil((s) => s.order.readyAt) },
        transitions: ({ a }) => [WaldeTransition.start(a), WaldeTransition.from(a).toEnd(), WaldeTransition.from(a).onFailure().to(a)],
      });
      expect(problems).toEqual([waits('a (failed) → a')]);
    });
  });
});
