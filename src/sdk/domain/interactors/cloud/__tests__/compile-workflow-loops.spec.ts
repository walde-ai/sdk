import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeInput, type WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';
import { WaldeStep, type WaldeStepClass } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow } from '@/sdk/domain/entities/workflow/walde-workflow';
import { type NamedStepClass, type NamedTaskClass, WorkflowDefinitionReader } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import { CompileWorkflow, type WorkflowCompilation } from '../compile-workflow';

const FILE = '/work/shop/dev/cloud/src/workflows/handle-order.ts';
const LABEL = 'The workflow "handle-order"';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStepClass = WaldeStepClass<any, any>;

function taskClass(input: unknown, output: unknown): AnyStepClass {
  return class {
    readonly inputSchema = input as WaldeInputSchema<unknown>;
    readonly outputSchema = output as WaldeInputSchema<unknown>;
  };
}

const CheckStock = taskClass(
  z.object({ sku: z.string(), quantity: z.number(), currency: z.string().optional() }),
  z.object({ sku: z.string(), available: z.boolean(), left: z.number(), note: z.string().optional() }),
);
const Reply = taskClass(z.object({ unavailable: z.array(z.object({ sku: z.string() })) }), z.object({}));
const Wait = taskClass(WaldeInput.none(), z.object({}));

const TASKS: readonly NamedTaskClass[] = [
  { taskClass: CheckStock, name: 'check-stock' }, { taskClass: Reply, name: 'reply' }, { taskClass: Wait, name: 'wait' },
];

const Item = z.object({ sku: z.string(), quantity: z.number() });
const StateSchema = z.object({
  items: z.array(Item),
  unavailable: z.array(z.object({ sku: z.string(), available: z.boolean() })).default([]),
  currency: z.string(),
  later: z.array(Item).optional(),
  order: z.object({ lines: z.array(Item), drafts: z.array(Item).optional() }),
  names: z.array(z.string()),
});

interface Parts {
  readonly steps: Readonly<Record<string, WaldeStep>>;
  readonly transitions?: (steps: Record<string, WaldeStep>) => readonly WaldeTransition[];
  readonly tasks?: readonly NamedTaskClass[];
  readonly projectSteps?: readonly NamedStepClass[];
}

/** Compiles a workflow over the state of this file. Without a table, its steps follow each other. */
function compile({ steps, transitions, tasks = [], projectSteps = [] }: Parts): WorkflowCompilation {
  class HandleOrderWorkflow extends WaldeWorkflow<unknown> {
    static readonly stateSchema = StateSchema as WaldeInputSchema<unknown>;
    readonly steps = steps as Record<string, WaldeStep>;

    transitions(all: Record<string, WaldeStep>): readonly WaldeTransition[] {
      const placed = Object.values(all);
      return transitions?.(all) ?? [
        WaldeTransition.start(placed[0]),
        ...placed.map((step, index) => (index + 1 < placed.length ? WaldeTransition.from(step).to(placed[index + 1]) : WaldeTransition.from(step).toEnd())),
      ];
    }
  }
  const source = new WorkflowDefinitionReader().fromModule(() => ({ HandleOrderWorkflow }), { filePath: FILE, projectTasks: [...TASKS, ...tasks], projectSteps, caseCategories: null });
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

const problemsOfStep = (step: WaldeStep, parts: Omit<Parts, 'steps'> = {}): readonly string[] => problemsOf({ steps: { checkStock: step }, ...parts });

describe('CompileWorkflow, a step with forEach', () => {
  const checkStock = WaldeStep.forEach((s) => s.items, CheckStock).collectInto((s) => s.unavailable, (r) => r.available.equals(false)).timeout('30s');

  it('compiles the list, the sources of the input, and what is collected', () => {
    const { workflow, warnings } = compiled({ steps: { checkStock, reply: WaldeStep.of(Reply) } });

    expect(warnings).toEqual([]);
    expect(workflow.apiVersion).toBe('2027-01-10');
    expect(workflow.steps).toEqual([
      {
        key: 'checkStock', kind: 'task', task: { name: 'check-stock' }, timeoutSeconds: 30, retry: { kind: 'none' }, repeatsOnChange: false,
        reads: [
          { field: 'sku', required: true, source: 'item-field' }, { field: 'quantity', required: true, source: 'item-field' },
          { field: 'currency', required: false, source: 'state' },
        ],
        writes: [],
        forEach: {
          path: ['items'],
          collect: { field: 'unavailable', fields: ['sku', 'available'], when: { kind: 'compare', path: ['available'], operator: 'eq', value: false } },
        },
        routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'step', key: 'reply' } }],
      },
      {
        key: 'reply', kind: 'task', task: { name: 'reply' }, timeoutSeconds: null, retry: { kind: 'none' }, repeatsOnChange: false,
        reads: [{ field: 'unavailable', required: true, source: 'state' }], writes: [], forEach: null,
        routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'end' } }],
      },
    ]);
  });

  it('collects every result without a filter, and none without collectInto', () => {
    const loop = WaldeStep.forEach((s) => s.items, CheckStock);
    const loops = [loop.collectInto((s) => s.unavailable), loop].map((step) => compiled({ steps: { checkStock: step } }).workflow.steps[0].forEach);

    expect(loops).toEqual([
      { path: ['items'], collect: { field: 'unavailable', fields: ['sku', 'available'], when: { kind: 'always' } } },
      { path: ['items'], collect: null },
    ]);
  });

  it('takes a list inside an object, and the whole item as "item"', () => {
    const Greet = taskClass(z.object({ item: z.string() }), z.object({}));
    const { steps } = compiled({
      steps: { lines: WaldeStep.forEach((s) => s.order.lines, CheckStock), greet: WaldeStep.forEach((s) => s.names, Greet) }, tasks: [{ taskClass: Greet, name: 'greet' }],
    }).workflow;

    expect(steps[0].forEach).toEqual({ path: ['order', 'lines'], collect: null });
    expect(steps[1]).toMatchObject({ reads: [{ field: 'item', required: true, source: 'item' }], forEach: { path: ['names'], collect: null } });
  });

  it('does not warn that a later step cannot read what a loop returns, and warns of a task that reads nothing of an item', () => {
    const { warnings } = compiled({ steps: { wait: WaldeStep.forEach((s) => s.items, Wait) } });
    expect(warnings).toEqual([
      `${LABEL}: the step "wait" loops over "items" but reads nothing of an item. Name an input field "item" or after a field of the item.`,
    ]);
    expect(compiled({ steps: { checkStock } }).warnings).toEqual([]);
  });

  it('passes on what the check of the collected element warns of', () => {
    const Any = taskClass(z.object({ sku: z.string() }), z.object({ sku: z.unknown(), available: z.boolean() }));
    const step = WaldeStep.forEach((s) => s.items, Any).collectInto((s) => s.unavailable);
    expect(compiled({ steps: { check: step }, tasks: [{ taskClass: Any, name: 'any' }] }).warnings)
      .toEqual([`${LABEL}: the type of "sku" that the step "check" collects into "unavailable" could not be checked.`]);
  });
});

describe('CompileWorkflow, the refusals of forEach and collectInto', () => {
  const loop = WaldeStep.forEach((s) => s.items, CheckStock);

  it.each<[string, WaldeStep, readonly string[]]>([
    ['a forEach that returns no field', WaldeStep.forEach((s) => s.items.length, CheckStock),
      ['The step "checkStock" has a forEach that does not return a field of the state; return the list itself, such as s.items.']],
    ['a forEach that is no function', WaldeStep.forEach('items' as never, CheckStock),
      ['The step "checkStock" has a forEach that does not return a field of the state; return the list itself, such as s.items.']],
    ['a forEach with a fallback', WaldeStep.forEach((s) => s.later ?? s.items, CheckStock),
      ['The step "checkStock" has a forEach that does not return a field of the state; return the list itself, such as s.items.']],
    ['a list that is not declared', WaldeStep.forEach((s) => s.goods, CheckStock), ['The step "checkStock" loops over "goods", which the state does not declare.']],
    ['a field that is no list', WaldeStep.forEach((s) => s.currency, CheckStock), ['The step "checkStock" loops over "currency", which is string; forEach needs a list.']],
    ['a list that is optional inside an object', WaldeStep.forEach((s) => s.order.drafts, CheckStock),
      ['The step "checkStock" loops over "order.drafts", and "drafts" is optional there.']],
    ['a collectInto that returns no field', loop.collectInto((s) => [s.unavailable]),
      ['The step "checkStock" has a collectInto that does not return a field of the state; return the list itself, such as s.items.']],
    ['a target that is not declared', loop.collectInto((s) => s.missing), ['The step "checkStock" collects into "missing", which is not a list field at the top level of the state.']],
    ['a target inside an object', loop.collectInto((s) => s.order.lines), ['The step "checkStock" collects into "order.lines", which is not a list field at the top level of the state.']],
    ['the list it loops over', loop.collectInto((s) => s.items), ['The step "checkStock" collects into "items", the list it loops over.']],
    ['a list that does not accept the results', loop.collectInto((s) => s.later),
      ['The step "checkStock" collects results into "later", whose items do not accept them: "quantity" is missing or optional in the output.']],
    ['both callbacks at once', WaldeStep.forEach((s) => s.goods, CheckStock).collectInto((s) => s.currency), [
      'The step "checkStock" loops over "goods", which the state does not declare.',
      'The step "checkStock" collects into "currency", which is not a list field at the top level of the state.',
    ]],
  ])('refuses %s', (_label, step, problems) => {
    expect(problemsOfStep(step)).toEqual(problems);
  });

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  it.each<[string, (r: any) => any, string]>([
    ['returns no condition', () => true, 'returned boolean; return a comparison such as s.<field>.equals(...).'],
    ['drops a comparison', (r) => r.available.equals(true) && r.left.greaterThan(3),
      'records a comparison it does not use. Combine comparisons with .and(...) and .or(...), not with && and ||.'],
    ['reads a field of the state', (r) => r.currency.equals('EUR'), 'reads "currency", which the output does not declare.'],
    ['uses a method of another type', (r) => r.available.greaterThan(1), 'uses greaterThan on "available", which is boolean.'],
    ['compares with a value of another type', (r) => r.left.equals('three'), 'compares "left" with "three"; the output declares it as number.'],
  ])('refuses a filter that %s', (_label, filter, message) => {
    expect(problemsOfStep(loop.collectInto((s) => s.unavailable, filter))).toEqual([`The collectInto filter of the step "checkStock" ${message}`]);
  });

  it('refuses an input that neither the items nor the state hold as the task needs it', () => {
    const Price = taskClass(z.object({ price: z.number(), quantity: z.string(), currency: z.number() }), z.object({}));
    expect(problemsOfStep(WaldeStep.forEach((s) => s.items, Price), { tasks: [{ taskClass: Price, name: 'price' }] })).toEqual([
      'The step "checkStock" reads "price", which neither the items of "items" nor the state declare.',
      'The step "checkStock" reads "quantity" of each item as string; the items of "items" declare it as number.',
      'The step "checkStock" reads "currency" as number; the state declares it as string.',
    ]);
  });

  it('refuses a list that is optional in the state and not written before, as any other input', () => {
    const later = WaldeStep.forEach((s) => s.later, CheckStock);
    const Plan = taskClass(WaldeInput.none(), z.object({ later: z.array(Item) }));

    expect(problemsOfStep(later)).toEqual(['The step "checkStock" reads "later", which is optional in the state and not written on the path checkStock.']);
    expect(compile({ steps: { plan: WaldeStep.of(Plan), checkStock: later }, tasks: [{ taskClass: Plan, name: 'plan' }] }).ok).toBe(true);
  });

  it('does not count what a loop collects as written, because its list can be empty', () => {
    const NeedsLater = taskClass(z.object({ later: z.array(Item) }), z.object({}));
    const Copy = taskClass(z.object({ item: Item }), Item);
    expect(problemsOf({
      steps: { copy: WaldeStep.forEach((s) => s.items, Copy).collectInto((s) => s.later), use: WaldeStep.of(NeedsLater) },
      tasks: [{ taskClass: NeedsLater, name: 'needs-later' }, { taskClass: Copy, name: 'copy' }],
    })).toEqual(['The step "use" reads "later", which is optional in the state and not written on the path copy → use.']);
  });

  it('refuses loops that can follow each other without end', () => {
    expect(problemsOf({
      steps: { first: loop, second: loop.timeout('10s') },
      transitions: ({ first, second }) => [
        WaldeTransition.start(first), WaldeTransition.from(first).to(second),
        WaldeTransition.from(second).to(first).when((s) => s.unavailable.isNotEmpty()), WaldeTransition.from(second).toEnd(),
      ],
    })).toEqual(['The loops first → second → first can follow each other without end when their lists are empty. Put a step that runs a task for no list, or a wait with a duration, between them.']);
  });

  it('loops over the items with an agent step as with a task', () => {
    const Classify = taskClass(z.object({ sku: z.string(), currency: z.string() }), z.object({ sku: z.string(), available: z.boolean() }));
    const projectSteps: readonly NamedStepClass[] = [{ kind: 'agent', stepClass: Classify, name: 'classify' }];
    const { workflow: { steps: [step] } } = compiled({ steps: { classify: WaldeStep.forEach((s) => s.items, Classify).collectInto((s) => s.unavailable) }, projectSteps });
    expect(step).toMatchObject({
      kind: 'agent', writes: [],
      reads: [{ field: 'sku', source: 'item-field' }, { field: 'currency', source: 'state' }],
      forEach: { path: ['items'], collect: { field: 'unavailable', fields: ['sku', 'available'] } },
    });
  });

  it('refuses an agent that talks with a person, a callback step and a human step, by the name of the file', () => {
    const [Ask, AskSupplier, AskOwner] = [1, 2, 3].map(() => taskClass(z.object({ sku: z.string() }), z.object({})));
    const projectSteps: readonly NamedStepClass[] = [
      { kind: 'agent', stepClass: Ask, name: 'ask', hasConversation: true }, { kind: 'callback', stepClass: AskSupplier, name: 'ask-supplier', outputSchema: { type: 'object' } },
      { kind: 'human', stepClass: AskOwner, name: 'ask-owner', human: { outputSchema: { type: 'object' }, channels: ['whatsapp'], choices: [], reply: {} } },
    ];
    expect(problemsOfStep(WaldeStep.forEach((s) => s.items, Ask).timeout('1d'), { projectSteps }))
      .toEqual(['The step "checkStock" runs the agent step "ask" in forEach, which accepts tasks and agents that talk with nobody. This agent talks with a person: ask about the whole list in one step.']);
    expect(problemsOfStep(WaldeStep.forEach((s) => s.items, AskSupplier), { projectSteps }))
      .toEqual(['The step "checkStock" runs the callback step "ask-supplier" in forEach, which accepts tasks and agents that talk with nobody.']);
    expect(problemsOfStep(WaldeStep.forEach((s) => s.items, AskOwner).timeout('1d'), { projectSteps }))
      .toEqual(['The step "checkStock" runs the human step "ask-owner" in forEach, which accepts tasks and agents that talk with nobody.']);
  });

  it('refuses a task without an output before it looks at the loop', () => {
    const Silent = taskClass(z.object({ sku: z.string() }), undefined);
    expect(problemsOfStep(WaldeStep.forEach((s) => s.goods, Silent).collectInto((s) => s.unavailable, (r) => r.any.equals(1)), { tasks: [{ taskClass: Silent, name: 'silent' }] }))
      .toEqual(['The step "checkStock" uses the task "silent", which declares no outputSchema; a step declares what it returns.']);
  });
});
