import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeCaseCategories } from '@/sdk/domain/entities/case/case-categories';
import type { ProjectCaseCategories } from '@/sdk/domain/entities/case/case-categories-definition-reader';
import { WaldeInput, type WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import { type NamedStepClass, type NamedTaskClass, WorkflowDefinitionReader } from '@/sdk/domain/entities/workflow/workflow-definition-reader';
import { Retry } from '@/sdk/domain/entities/workflow/retry';
import { WaldeStep, type WaldeStepClass } from '@/sdk/domain/entities/workflow/walde-step';
import { WaldeTransition } from '@/sdk/domain/entities/workflow/walde-transition';
import { WaldeWorkflow } from '@/sdk/domain/entities/workflow/walde-workflow';
import type { WorkflowHuman } from '@/sdk/domain/entities/workflow/workflow-source';
import { MAX_ESCALATION_REASON_CHARS, MAX_WORKFLOW_DEFINITION_BYTES, MAX_WORKFLOW_DEFINITION_DEPTH } from '@/sdk/domain/entities/workflow/workflow-limits';
import { CompileWorkflow, type WorkflowCompilation } from '../compile-workflow';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AnyStepClass = WaldeStepClass<any, any>;

const FILE = '/work/shop/dev/cloud/src/workflows/handle-customer-request.ts';
const FILE_TEXT = 'The workflow file "dev/cloud/src/workflows/handle-customer-request.ts"';

/** A task class of the project, with the schemas a test gives it. */
function taskClass(input: unknown, output: unknown): AnyStepClass {
  return class {
    readonly inputSchema = input as WaldeInputSchema<unknown>;
    readonly outputSchema = output as WaldeInputSchema<unknown>;
  };
}

const Classify = taskClass(
  z.object({ message: z.string() }),
  z.object({ category: z.enum(['order', 'complaint', 'question']), items: z.array(z.string()) }),
);
const CreateOrder = taskClass(z.object({ message: z.string(), items: z.array(z.string()) }), z.object({ orderId: z.string() }));
const NotifyOwner = taskClass(z.object({ message: z.string() }), z.object({}));
const ReplyGeneric = taskClass(z.object({ message: z.string(), orderId: z.string().optional() }), z.object({}));

const PROJECT_TASKS: readonly NamedTaskClass[] = [
  { taskClass: Classify, name: 'classify' },
  { taskClass: CreateOrder, name: 'create-order' },
  { taskClass: NotifyOwner, name: 'notify-owner' },
  { taskClass: ReplyGeneric, name: 'reply-generic' },
];

/** Every task of the project stops after 30 seconds. */
const TASK_TIMEOUTS: ReadonlyMap<string, number> = new Map(PROJECT_TASKS.map(({ name }) => [name, 30]));

const RequestStateSchema = z.object({
  message: z.string(),
  category: z.enum(['order', 'complaint', 'question']).optional(),
  items: z.array(z.string()).optional(),
  orderId: z.string().optional(),
});
type RequestState = z.infer<typeof RequestStateSchema>;

/** The example of the specification. */
class HandleCustomerRequestWorkflow extends WaldeWorkflow<RequestState> {
  static readonly stateSchema = RequestStateSchema;
  static readonly upgradePolicy = WaldeWorkflow.PINNED;

  readonly steps = {
    classify: WaldeStep.of(Classify),
    createOrder: WaldeStep.of(CreateOrder),
    escalateComplaint: WaldeStep.of(NotifyOwner),
    escalateLargeOrder: WaldeStep.of(NotifyOwner),
    reply: WaldeStep.of(ReplyGeneric),
  };

  transitions(steps: typeof this.steps): readonly WaldeTransition<RequestState>[] {
    return [
      WaldeTransition.start(steps.classify),
      WaldeTransition.from(steps.classify).to(steps.escalateLargeOrder)
        .when((s) => s.category.equals('order').and(s.items.length.greaterThan(20))),
      WaldeTransition.from(steps.classify).to(steps.createOrder).when((s) => s.category.equals('order')),
      WaldeTransition.from(steps.classify).to(steps.escalateComplaint).when((s) => s.category.equals('complaint')),
      WaldeTransition.from(steps.classify).to(steps.reply),
      WaldeTransition.from(steps.createOrder, steps.reply).toEnd(),
      WaldeTransition.from(steps.escalateComplaint, steps.escalateLargeOrder).toEscalate('The owner has been notified and must take over'),
    ];
  }
}

interface WorkflowParts {
  readonly state?: unknown;
  readonly statics?: Readonly<Record<string, unknown>>;
  readonly members?: Readonly<Record<string, unknown>>;
  readonly steps?: Readonly<Record<string, unknown>>;
  readonly transitions?: (steps: Record<string, WaldeStep>) => unknown;
  readonly tasks?: readonly NamedTaskClass[];
  /** The case categories of the project; it has none when absent. */
  readonly caseCategories?: ProjectCaseCategories;
}

/** The module of a workflow file whose class has the parts a test gives, and a valid one for every other part. */
function moduleOf(parts: WorkflowParts): object {
  const { state = RequestStateSchema, statics = {}, members = {}, transitions } = parts;
  const steps = parts.steps ?? { classify: WaldeStep.of(Classify) };
  const Workflow = class HandleCustomerRequestWorkflow extends WaldeWorkflow<unknown> {
    static readonly stateSchema = state as WaldeInputSchema<unknown>;

    readonly steps = steps as Record<string, WaldeStep>;

    transitions(all: Record<string, WaldeStep>): readonly WaldeTransition[] {
      if (transitions !== undefined) {
        return transitions(all) as readonly WaldeTransition[];
      }
      const [first, ...rest] = Object.values(all);
      return [WaldeTransition.start(first), WaldeTransition.from(first, ...rest).toEnd()];
    }

    constructor() {
      super();
      Object.assign(this, members);
    }
  };
  Object.assign(Workflow, statics);
  return { HandleCustomerRequestWorkflow: Workflow };
}

function compileModule(
  moduleNamespace: object, filePath = FILE, projectTasks = PROJECT_TASKS, projectSteps: readonly NamedStepClass[] = [], caseCategories: ProjectCaseCategories | null = null,
): WorkflowCompilation {
  const source = new WorkflowDefinitionReader().fromModule(() => moduleNamespace, { filePath, projectTasks, projectSteps, caseCategories });
  // What the push compiles has crossed a process boundary as JSON.
  return new CompileWorkflow().execute({ source: JSON.parse(JSON.stringify(source)), taskTimeouts: TASK_TIMEOUTS });
}

function compile(parts: WorkflowParts): WorkflowCompilation {
  return compileModule(moduleOf(parts), FILE, [...PROJECT_TASKS, ...(parts.tasks ?? [])], [], parts.caseCategories);
}

/** The problems of a refused graph, each as its message without the bullet. */
function problemsOf(parts: WorkflowParts): readonly string[] {
  const result = compile(parts);
  if (result.ok) {
    throw new Error('The workflow compiles.');
  }
  const [first, ...problems] = result.refusal.split('\n  - ');
  expect(first).toBe(`${FILE_TEXT} has ${problems.length} ${problems.length === 1 ? 'problem' : 'problems'}:`);
  return problems;
}

function warningsOf(parts: WorkflowParts): readonly string[] {
  const result = compile(parts);
  if (!result.ok) {
    throw new Error(result.refusal);
  }
  return result.warnings;
}

/** The parts of a workflow with one step, `work`, whose task has these schemas. */
function oneStep(input: unknown, output: unknown, state?: unknown): WorkflowParts {
  const Work = taskClass(input, output);
  return { ...(state === undefined ? {} : { state }), steps: { work: WaldeStep.of(Work) }, tasks: [{ taskClass: Work, name: 'do-work' }] };
}

/** The parts of a workflow whose step `classify` takes a row only when the condition holds. */
function withCondition(condition: (s: never) => unknown): WorkflowParts {
  return {
    transitions: ({ classify }) => [
      WaldeTransition.start(classify),
      WaldeTransition.from(classify).toEnd().when(condition as never),
      WaldeTransition.from(classify).toEnd(),
    ],
  };
}

describe('CompileWorkflow, a workflow it accepts', () => {
  it('compiles the example of the specification', () => {
    const always = { kind: 'always' };
    const isOrder = { kind: 'compare', path: ['category'], operator: 'eq', value: 'order' };
    const toEnd = [{ on: 'success', when: always, target: { kind: 'end' } }];
    const toEscalate = [{ on: 'success', when: always, target: { kind: 'escalate', reason: 'The owner has been notified and must take over' } }];
    const message = { field: 'message', required: true, source: 'state' };
    const once = { forEach: null, timeoutSeconds: null, retry: { kind: 'none' }, repeatsOnChange: false };

    expect(compileModule({ HandleCustomerRequestWorkflow })).toEqual({
      ok: true,
      warnings: [],
      workflow: {
        apiVersion: '2027-01-10',
        name: 'handle-customer-request',
        upgradePolicy: 'PINNED',
        defaultCategory: null,
        stateSchema: {
          type: 'object',
          properties: {
            message: { type: 'string' },
            category: { type: 'string', enum: ['order', 'complaint', 'question'] },
            items: { type: 'array', items: { type: 'string' } },
            orderId: { type: 'string' },
          },
          required: ['message'],
          additionalProperties: false,
        },
        startStep: 'classify',
        steps: [
          {
            key: 'classify',
            kind: 'task',
            task: { name: 'classify' },
            reads: [message],
            writes: ['category', 'items'],
            ...once,
            routes: [
              {
                on: 'success',
                when: { kind: 'and', conditions: [isOrder, { kind: 'length', path: ['items'], operator: 'gt', value: 20 }] },
                target: { kind: 'step', key: 'escalateLargeOrder' },
              },
              { on: 'success', when: isOrder, target: { kind: 'step', key: 'createOrder' } },
              { on: 'success', when: { ...isOrder, value: 'complaint' }, target: { kind: 'step', key: 'escalateComplaint' } },
              { on: 'success', when: always, target: { kind: 'step', key: 'reply' } },
            ],
          },
          { key: 'createOrder', kind: 'task', task: { name: 'create-order' }, reads: [message, { field: 'items', required: true, source: 'state' }], writes: ['orderId'], ...once, routes: toEnd },
          { key: 'escalateComplaint', kind: 'task', task: { name: 'notify-owner' }, reads: [message], writes: [], ...once, routes: toEscalate },
          { key: 'escalateLargeOrder', kind: 'task', task: { name: 'notify-owner' }, reads: [message], writes: [], ...once, routes: toEscalate },
          { key: 'reply', kind: 'task', task: { name: 'reply-generic' }, reads: [message, { field: 'orderId', required: false, source: 'state' }], writes: [], ...once, routes: toEnd },
        ],
        triggers: [],
        opening: { intent: null, title: null, requester: null },
        versionClass: null,
        versionChain: [{ version: null, stateSchemaHash: expect.stringMatching(/^[0-9a-f]{64}$/), renamedSteps: {} }],
        upgrade: null,
      },
    });
  });

  it('names the task the push builds from an agent step, and reads its two schemas as those of a task', () => {
    const AgentClassify = taskClass(z.object({ message: z.string() }), z.object({ category: z.enum(['order', 'question']).default('question') }));
    const steps = { classify: WaldeStep.of(AgentClassify), reply: WaldeStep.of(ReplyGeneric) };
    const transitions = (all: Record<string, WaldeStep>) => [
      WaldeTransition.start(all.classify), WaldeTransition.from(all.classify).to(all.reply), WaldeTransition.from(all.reply).toEnd(),
    ];
    expect(compileModule(moduleOf({ steps, transitions }), FILE, PROJECT_TASKS, [{ kind: 'agent', stepClass: AgentClassify, name: 'classify' }])).toMatchObject({
      ok: true,
      warnings: [],
      workflow: {
        steps: [
          { key: 'classify', kind: 'agent', task: { name: 'walde-step-classify' }, reads: [{ field: 'message', required: true, source: 'state' }], writes: ['category'] },
          { key: 'reply', kind: 'task', task: { name: 'reply-generic' } },
        ],
      },
    });
  });

  it('answers the same text for the same class', () => {
    const [first, second] = [1, 2].map(() => JSON.stringify(compileModule({ HandleCustomerRequestWorkflow })));

    expect(first).toBe(second);
  });

  it('compiles a workflow whose only end is an escalation, with and without a condition', () => {
    const result = compile({
      transitions: ({ classify }) => [
        WaldeTransition.start(classify),
        WaldeTransition.from(classify).toEscalate('This is a complaint').when((s) => s.category.equals('complaint')),
        WaldeTransition.from(classify).toEscalate('è'.repeat(MAX_ESCALATION_REASON_CHARS)),
      ],
    });

    expect(result).toMatchObject({
      ok: true,
      warnings: [],
      workflow: {
        steps: [{
          routes: [
            { on: 'success', when: { kind: 'compare', path: ['category'], operator: 'eq', value: 'complaint' }, target: { kind: 'escalate', reason: 'This is a complaint' } },
            { on: 'success', when: { kind: 'always' }, target: { kind: 'escalate', reason: 'è'.repeat(500) } },
          ],
        }],
      },
    });
  });

  it('compiles a loop made of transitions', () => {
    const Draft = taskClass(z.object({ message: z.string(), feedback: z.string().optional() }), z.object({ draft: z.string() }));
    const Review = taskClass(z.object({ draft: z.string() }), z.object({ approved: z.boolean(), feedback: z.string().optional() }));
    const result = compile({
      state: z.object({ message: z.string(), draft: z.string().optional(), approved: z.boolean().optional(), feedback: z.string().optional() }),
      steps: { draft: WaldeStep.of(Draft), review: WaldeStep.of(Review) },
      tasks: [{ taskClass: Draft, name: 'draft' }, { taskClass: Review, name: 'review' }],
      transitions: ({ draft, review }) => [
        WaldeTransition.start(draft),
        WaldeTransition.from(draft).to(review),
        WaldeTransition.from(review).toEnd().when((s) => s.approved.equals(true)),
        WaldeTransition.from(review).to(draft),
      ],
    });

    expect(result).toMatchObject({ ok: true, warnings: [] });
  });

  it('reads no field for a step whose task takes no input, and counts a field with a default as there', () => {
    expect(compile(oneStep(WaldeInput.none(), z.object({ note: z.string() }), z.object({ note: z.string().optional() }))))
      .toMatchObject({ ok: true, workflow: { steps: [{ reads: [], writes: ['note'] }] } });
    expect(compile(oneStep(z.object({ tries: z.number() }), z.object({}), z.object({ tries: z.number().default(0) }))))
      .toMatchObject({ ok: true, workflow: { steps: [{ reads: [{ field: 'tries', required: true, source: 'state' }] }] } });
  });

  it('writes joined objects in the state as one, so that no side refuses the fields of the other', () => {
    const order = z.object({ customer: z.string() }).describe('Who ordered').and(z.object({ total: z.number() }));

    expect(compile(oneStep(z.object({}), z.object({ order }), z.object({ order })))).toMatchObject({
      ok: true,
      workflow: {
        stateSchema: {
          properties: { order: { type: 'object', properties: { customer: { type: 'string' }, total: { type: 'number' } }, required: ['customer', 'total'], additionalProperties: false } },
        },
      },
    });
  });

  it('is pinned when the class says nothing', () => {
    expect(compile({})).toMatchObject({ ok: true, workflow: { upgradePolicy: 'PINNED' } });
  });

  it.each([WaldeWorkflow.PINNED, WaldeWorkflow.UPGRADE_BY_NAME])('carries the policy %s that the class sets', (upgradePolicy) => {
    expect(compile({ statics: { upgradePolicy } })).toMatchObject({ ok: true, workflow: { upgradePolicy } });
  });
});

describe('CompileWorkflow, retries, timeouts and failure routes', () => {
  const always = { kind: 'always' };
  const reason = 'The owner has been notified and must take over';
  const work = WaldeStep.of(NotifyOwner);
  /** The routes of a compiled step, each as `<outcome> → <target>`, with `?` for one that has a condition. */
  const routesOf = (parts: WorkflowParts): Readonly<Record<string, readonly string[]>> => {
    const result = compile(parts);
    if (!result.ok) {
      throw new Error(result.refusal);
    }
    return Object.fromEntries(result.workflow.steps.map(({ key, routes }) => [key, routes.map(({ on, when, target }) =>
      `${on} → ${target.kind === 'step' ? target.key : target.kind}${when.kind === 'always' ? '' : '?'}`)]));
  };

  it('compiles the example of the specification', () => {
    const result = compile({
      steps: {
        checkStock: WaldeStep.of(Classify).retry(Retry.exponential(3, '5s')),
        createOrder: WaldeStep.of(CreateOrder).timeout('20s').retry(Retry.exponential(5, '2s')),
        reportSlowOrder: WaldeStep.of(NotifyOwner),
        escalateFailure: WaldeStep.of(NotifyOwner).retry(Retry.none()),
      },
      transitions: ({ checkStock, createOrder, reportSlowOrder, escalateFailure }) => [
        WaldeTransition.start(checkStock),
        WaldeTransition.from(checkStock).to(createOrder),
        WaldeTransition.from(createOrder).toEnd(),
        WaldeTransition.from(createOrder).onTimeout().to(reportSlowOrder),
        WaldeTransition.from(reportSlowOrder, escalateFailure).toEscalate(reason),
        WaldeTransition.fromAny().onFailure().to(escalateFailure),
      ],
    });
    const failure = { on: 'failure', when: always, target: { kind: 'step', key: 'escalateFailure' } };
    const escalation = { on: 'success', when: always, target: { kind: 'escalate', reason } };

    expect(result).toMatchObject({ ok: true, warnings: [], workflow: { apiVersion: '2027-01-10' } });
    expect(result.ok && result.workflow.steps.map(({ key, timeoutSeconds, retry, routes }) => ({ key, timeoutSeconds, retry, routes }))).toEqual([
      {
        ...{ key: 'checkStock', timeoutSeconds: null, retry: { kind: 'exponential', retries: 3, firstDelaySeconds: 5 } },
        routes: [{ on: 'success', when: always, target: { kind: 'step', key: 'createOrder' } }, failure],
      },
      {
        ...{ key: 'createOrder', timeoutSeconds: 20, retry: { kind: 'exponential', retries: 5, firstDelaySeconds: 2 } },
        routes: [{ on: 'success', when: always, target: { kind: 'end' } }, failure, { on: 'timeout', when: always, target: { kind: 'step', key: 'reportSlowOrder' } }],
      },
      { key: 'reportSlowOrder', timeoutSeconds: null, retry: { kind: 'none' }, routes: [escalation, failure] },
      { key: 'escalateFailure', timeoutSeconds: null, retry: { kind: 'none' }, routes: [escalation] },
    ]);
  });

  it('writes the rows of fromAny() into every step they apply to, in their order and with their conditions', () => {
    expect(routesOf({
      steps: { first: WaldeStep.of(Classify), own: WaldeStep.of(NotifyOwner), escalate: WaldeStep.of(NotifyOwner), tell: WaldeStep.of(NotifyOwner) },
      transitions: ({ first, own, escalate, tell }) => [
        WaldeTransition.fromAny().onFailure().toEnd().when((s) => s.message.isEmpty()),
        WaldeTransition.start(first),
        WaldeTransition.from(own).onFailure().toEnd(),
        WaldeTransition.from(first).to(own),
        WaldeTransition.fromAny().onFailure().to(escalate),
        WaldeTransition.from(own, tell).toEnd(),
        WaldeTransition.from(escalate).to(tell),
      ],
    })).toEqual({
      first: ['success → own', 'failure → end?', 'failure → escalate'],
      own: ['success → end', 'failure → end'],
      escalate: ['success → tell'],
      tell: ['success → end'],
    });
  });

  it('accepts the two ends of every range, and the timeout of an agent step beyond the one of its profile', () => {
    const steps = { shortest: work.timeout('1s').retry(Retry.exponential(1, '1s')), longest: work.retry(Retry.exponential(10, '15m')) };
    expect(compile({ steps })).toMatchObject({
      ok: true,
      workflow: { steps: [{ timeoutSeconds: 1, retry: { retries: 1, firstDelaySeconds: 1 } }, { retry: { retries: 10, firstDelaySeconds: 900 } }] },
    });
    const agent = { kind: 'agent', stepClass: NotifyOwner, name: 'notify' } as const;
    expect(compileModule(moduleOf({ steps: { notify: work.timeout('365d') } }), FILE, [], [agent]))
      .toMatchObject({ ok: true, warnings: [], workflow: { steps: [{ kind: 'agent', timeoutSeconds: 31_536_000 }] } });
  });

  describe('the timeout of a step whose agent talks with a person', () => {
    const talking = { kind: 'agent', stepClass: NotifyOwner, name: 'notify', hasConversation: true } as const;
    const compileWith = (step: WaldeStep) => compileModule(moduleOf({ steps: { notify: step } }), FILE, [], [talking]);

    it.each([['1m', 60], ['30d', 2_592_000]] as const)('can be %s', (given, timeoutSeconds) => {
      expect(compileWith(work.timeout(given))).toMatchObject({ ok: true, warnings: [], workflow: { steps: [{ kind: 'agent', timeoutSeconds }] } });
    });

    it('can be left out, and is then no part of the definition', () => {
      const result = compileWith(work);
      expect(result).toMatchObject({ ok: true, workflow: { steps: [{ timeoutSeconds: null }] } });
      expect(result.ok && result.workflow.steps[0]).not.toHaveProperty('hasConversation');
    });

    it.each(['59s', '31d', '365d'] as const)('cannot be %s', (given) => {
      expect(compileWith(work.timeout(given))).toMatchObject({
        ok: false, refusal: expect.stringContaining(`The step "notify" has the timeout "${given}", but its agent talks with a person; use 1 minute to 30 days, such as '2d'.`),
      });
    });
  });

  const timeout = (given: string): string =>
    `The step "work" has the timeout ${given}; a timeout is a whole number followed by s, m, h or d, from 1 second to 365 days, such as '30s' or '2d'.`;
  const retries = (given: string): string => `The step "work" retries ${given} times; Retry.exponential takes 1 to 10 retries.`;
  const delay = (given: string): string => `The step "work" has the first retry delay ${given}; use 1 second to 15 minutes, such as '5s'.`;
  const policy = 'The step "work" has a retry that is not Retry.exponential(...) or Retry.none().';
  it.each<[WaldeStep, readonly string[]]>([
    [work.timeout('20 seconds' as '20s'), [timeout('"20 seconds"')]],
    [work.timeout('0s'), [timeout('"0s"')]],
    [work.timeout('366d'), [timeout('"366d"')]],
    [work.timeout(20 as never), [timeout('20')]],
    [work.timeout(undefined as never), [timeout('undefined')]],
    [work.retry(3 as never), [policy]],
    [work.retry(undefined as never), [policy]],
    [work.retry(Retry.exponential(0, '5s')), [retries('0')]],
    [work.retry(Retry.exponential(11, '5s')), [retries('11')]],
    [work.retry(Retry.exponential(1.5, '5s')), [retries('1.5')]],
    [work.retry(Retry.exponential(Number.NaN, '16m')), [retries('NaN'), delay('"16m"')]],
    [work.retry(Retry.exponential(3, '0s')).timeout('soon' as '1s'), [timeout('"soon"'), delay('"0s"')]],
    [work.retry(Retry.exponential(3, 5 as never)), [delay('5')]],
  ])('refuses the settings %#', (step, problems) => {
    expect(problemsOf({ steps: { work: step } })).toEqual(problems);
  });

  it('names fromAny() for a problem of its rows', () => {
    const foreign = WaldeStep.of(NotifyOwner);
    const withRow = (row: unknown): WorkflowParts => ({
      transitions: ({ classify }) => [WaldeTransition.start(classify), WaldeTransition.from(classify).toEnd(), row, WaldeTransition.fromAny().onFailure().toEnd()],
    });
    expect(problemsOf(withRow(WaldeTransition.fromAny().onFailure().toEscalate('').when((s) => s.nothing.isEmpty())))).toEqual([
      'A condition of fromAny() reads "nothing", which the state does not declare.',
      'fromAny() ends with toEscalate(...) and no reason; give one line of 1 to 500 characters that says why a person must take over.',
    ]);
    expect(problemsOf(withRow(WaldeTransition.fromAny().onFailure().toEnd())))
      .toEqual(['fromAny() has an onFailure() transition without when(...) before its last one; the rows after it never match.']);
    expect(problemsOf(withRow(WaldeTransition.fromAny().onFailure().to(foreign).when((s) => s.message.isEmpty()))))
      .toEqual(['A transition refers to a step that is not in steps.']);
  });

  it('counts a row of fromAny() once for every step it applies to', () => {
    const steps = Object.fromEntries(Array.from({ length: 100 }, (_unused, index) => [`step${index}`, WaldeStep.of(NotifyOwner)]));
    const withRowsOfAny = (count: number): WorkflowParts => ({
      steps,
      transitions: (all) => {
        const list = Object.values(all);
        return [
          WaldeTransition.start(list[0]),
          ...list.map((step, index) => (index === 99 ? WaldeTransition.from(step).toEnd() : WaldeTransition.from(step).to(list[index + 1]))),
          ...Array.from({ length: count - 1 }, () => WaldeTransition.fromAny().onFailure().toEnd().when((s) => s.message.isEmpty())),
          WaldeTransition.fromAny().onFailure().toEnd(),
        ];
      },
    });
    expect(compile(withRowsOfAny(1))).toMatchObject({ ok: true });
    expect(compile(withRowsOfAny(2))).toEqual({
      ok: false,
      refusal: `${FILE_TEXT} declares 300 transitions, with a copy of the fromAny() rows for every step they apply to, exceeding the limit of 200.`,
    });
  });

  it('reads a workflow of an SDK that predates all of them as one without retries, whose rows are for a success', () => {
    const { rows, ...source } = new WorkflowDefinitionReader().fromModule(() => moduleOf({}), { filePath: FILE, projectTasks: PROJECT_TASKS, projectSteps: [], caseCategories: null });
    const older = { ...source, rows: rows.map(({ from, target, condition }) => ({ from, target, condition })) };

    expect(new CompileWorkflow().execute({ source: older, taskTimeouts: TASK_TIMEOUTS })).toEqual(compile({}));
  });
});

describe('CompileWorkflow, a callback step', () => {
  const RequestQuote = taskClass(z.object({ message: z.string() }), z.object({ orderId: z.string().default('none') }));
  /** What the reader of the step exports: the input side, where the default is not required. */
  const outputSchema = { type: 'object', properties: { orderId: { type: 'string', default: 'none' } } };
  const quote = WaldeStep.of(RequestQuote);
  const project: readonly NamedStepClass[] = [{ kind: 'callback', stepClass: RequestQuote, name: 'request-quote', outputSchema }];
  const compileStep = (requestQuote: WaldeStep): WorkflowCompilation => compileModule(moduleOf({ steps: { requestQuote } }), FILE, [], project);

  it('is a step of its own kind, whose task has the name of its file and whose answer has the schema that the other system sees', () => {
    const result = compileStep(quote.timeout('7d'));
    expect(result).toMatchObject({ ok: true, warnings: [] });
    expect(result.ok && result.workflow.steps).toEqual([{
      key: 'requestQuote',
      kind: 'callback',
      callback: { outputSchema },
      task: { name: 'request-quote' },
      reads: [{ field: 'message', required: true, source: 'state' }],
      writes: ['orderId'],
      forEach: null,
      timeoutSeconds: 604_800,
      retry: { kind: 'none' },
      repeatsOnChange: false,
      routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'end' } }],
    }]);
  });

  it('gives the next step a field with a default for certain, because the platform fills it', () => {
    const NeedsOrder = taskClass(z.object({ orderId: z.string() }), z.object({}));
    const module = moduleOf({
      steps: { requestQuote: quote.timeout('1d'), use: WaldeStep.of(NeedsOrder) },
      transitions: ({ requestQuote, use }) => [WaldeTransition.start(requestQuote), WaldeTransition.from(requestQuote).to(use), WaldeTransition.from(use).toEnd()],
    });
    expect(compileModule(module, FILE, [{ taskClass: NeedsOrder, name: 'use' }], project)).toMatchObject({ ok: true, warnings: [] });
  });

  it('warns when it has no timeout, and never compares the one it has with that of its task', () => {
    const warning = 'The workflow "handle-customer-request": the step "requestQuote" waits for a callback without a timeout, so a run waits forever if no answer comes. Add .timeout(...).';
    expect(compileStep(quote)).toMatchObject({ ok: true, warnings: [warning] });
    const source = new WorkflowDefinitionReader()
      .fromModule(() => moduleOf({ steps: { requestQuote: quote.timeout('90d') } }), { filePath: FILE, projectTasks: [], projectSteps: project, caseCategories: null });
    expect(new CompileWorkflow().execute({ source, taskTimeouts: new Map([['request-quote', 30]]) })).toMatchObject({ ok: true, warnings: [] });
  });
});

describe('CompileWorkflow, a human step', () => {
  const ApproveRefund = taskClass(z.object({ message: z.string() }), z.object({ orderId: z.string() }));
  const human: WorkflowHuman = {
    outputSchema: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] },
    channels: ['whatsapp'],
    choices: [{ key: 'reject', label: 'No' }, { key: 'approve', label: 'Yes' }],
    reply: { orderId: 'answer' },
  };
  const approve = WaldeStep.of(ApproveRefund);
  const project: readonly NamedStepClass[] = [{ kind: 'human', stepClass: ApproveRefund, name: 'approve-refund', human }];
  const compileStep = (approveRefund: WaldeStep): WorkflowCompilation => compileModule(moduleOf({ steps: { approveRefund } }), FILE, [], project);

  it('is a step of its own kind, whose task has the name of its file, with how it asks', () => {
    const result = compileStep(approve.timeout('2d').retry(Retry.exponential(2, '5s')));
    expect(result).toMatchObject({ ok: true, warnings: [] });
    expect(result.ok && result.workflow.steps).toEqual([{
      key: 'approveRefund',
      kind: 'human',
      human,
      task: { name: 'approve-refund' },
      reads: [{ field: 'message', required: true, source: 'state' }],
      writes: ['orderId'],
      forEach: null,
      timeoutSeconds: 172_800,
      retry: { kind: 'exponential', retries: 2, firstDelaySeconds: 5 },
      repeatsOnChange: false,
      routes: [{ on: 'success', when: { kind: 'always' }, target: { kind: 'end' } }],
    }]);
  });

  it.each(['1m', '60s', '30d', '720h'] as const)('may wait for %s', (timeout) => {
    expect(compileStep(approve.timeout(timeout))).toMatchObject({ ok: true, warnings: [] });
  });

  it.each<[string, WaldeStep]>([
    ['none', approve],
    ['one below a minute', approve.timeout('59s')],
    ['one above 30 days', approve.timeout('2592001s')],
    ['one that is no duration', approve.timeout('soon' as never)],
  ])('is refused with the timeout: %s', (_label, step) => {
    expect(compileStep(step)).toEqual({
      ok: false, refusal: expect.stringContaining('The step "approveRefund" asks a person without a timeout. Add .timeout(...), from 1m to 30d.'),
    });
  });

  it('names a wrong retry beside the missing timeout', () => {
    const result = compileStep(approve.retry('twice' as never));
    expect(result.ok ? '' : result.refusal).toMatch(/without a timeout[\s\S]*has a retry that is not Retry\.exponential/);
  });

  it('may stand in a circle of transitions, because a person ends each round', () => {
    const again = moduleOf({
      steps: { approveRefund: approve.timeout('1d') },
      transitions: ({ approveRefund }) => [
        WaldeTransition.start(approveRefund),
        WaldeTransition.from(approveRefund).to(approveRefund).when((s) => s.orderId.equals('later')),
        WaldeTransition.from(approveRefund).toEnd(),
      ],
    });
    expect(compileModule(again, FILE, [], project)).toMatchObject({ ok: true, warnings: [] });
  });
});

describe('CompileWorkflow, the default category', () => {
  class RequestCategories extends WaldeCaseCategories {
    readonly paths = ['orders', 'orders/new', 'complaints'];
  }
  const caseCategories: ProjectCaseCategories = { categoriesClass: RequestCategories, paths: new RequestCategories().paths };
  const refusal = (statics: WorkflowParts['statics'], project?: ProjectCaseCategories): (() => WorkflowCompilation) =>
    () => compile({ statics, caseCategories: project });

  it.each(['orders', 'orders/new'])('writes the category %s into the definition', (defaultCategory) => {
    expect(compile({ statics: { categories: RequestCategories, defaultCategory }, caseCategories }))
      .toMatchObject({ ok: true, workflow: { defaultCategory }, warnings: [] });
  });

  it.each([
    ['neither member', {}],
    ['the class alone', { categories: RequestCategories }],
    ['both as null', { categories: null, defaultCategory: null }],
    ['both as undefined', { categories: undefined, defaultCategory: undefined }],
  ])('writes none for a workflow with %s', (_label, statics) => {
    expect(compile({ statics, caseCategories })).toMatchObject({ ok: true, workflow: { defaultCategory: null } });
  });

  it('keeps the list of the project out of the definition', () => {
    const statics = { categories: RequestCategories, defaultCategory: 'orders' };
    const longer = { ...caseCategories, paths: [...caseCategories.paths, 'refunds'] };

    expect(compile({ statics, caseCategories: longer })).toEqual(compile({ statics, caseCategories }));
  });

  it('writes none for a source read by an SDK that predates the member', () => {
    const { defaultCategory: _newer, ...source } = new WorkflowDefinitionReader()
      .fromModule(() => moduleOf({}), { filePath: FILE, projectTasks: PROJECT_TASKS, caseCategories: null });

    expect(new CompileWorkflow().execute({ source, taskTimeouts: TASK_TIMEOUTS })).toMatchObject({ ok: true, workflow: { defaultCategory: null } });
  });

  it('refuses a class that is not the one of the project, an equal one and one of a project without the file too', () => {
    class Copy extends WaldeCaseCategories {
      readonly paths = caseCategories.paths;
    }
    const expected = `${FILE_TEXT} declares categories that are not the class exported by dev/cloud/src/cases/categories.ts.`;

    expect(refusal({ categories: Copy, defaultCategory: 'orders' }, caseCategories)).toThrow(expected);
    expect(refusal({ categories: Copy }, caseCategories)).toThrow(expected);
    expect(refusal({ categories: 'orders' }, caseCategories)).toThrow(expected);
    expect(refusal({ categories: RequestCategories, defaultCategory: 'orders' })).toThrow(expected);
  });

  it('refuses a default without the class, and names the class of the project when there is one', () => {
    const expected = `${FILE_TEXT} declares a defaultCategory without categories; add static readonly categories =`;

    expect(refusal({ defaultCategory: 'orders' }, caseCategories)).toThrow(`${expected} RequestCategories.`);
    expect(refusal({ defaultCategory: 'orders' })).toThrow(`${expected} <Class>.`);
  });

  it.each([['refunds', 'refunds'], ['Orders', 'Orders'], ['', ''], [7, '7']])('refuses the default %j, which the list lacks', (defaultCategory, text) => {
    expect(refusal({ categories: RequestCategories, defaultCategory }, caseCategories))
      .toThrow(`${FILE_TEXT} declares the defaultCategory "${text}", which is not among the paths of RequestCategories.`);
  });

  it.each(['categories', 'defaultCategory'])('refuses the member %s without static, which would otherwise have no effect', (member) => {
    expect(() => compile({ members: { [member]: undefined }, caseCategories }))
      .toThrow(`${FILE_TEXT} declares "${member}" without static; write static readonly ${member}.`);
  });
});

describe('CompileWorkflow, a problem of the file', () => {
  const refusal = (parts: WorkflowParts): (() => WorkflowCompilation) => () => compile(parts);

  it('asks for exactly one class', () => {
    class Second extends HandleCustomerRequestWorkflow {}

    expect(() => compileModule({ helper: () => undefined }))
      .toThrow(`${FILE_TEXT} must export exactly one class that extends WaldeWorkflow; found 0.`);
    expect(() => compileModule({ HandleCustomerRequestWorkflow, Second }))
      .toThrow(`${FILE_TEXT} must export exactly one class that extends WaldeWorkflow; found 2.`);
    expect(compileModule({ HandleCustomerRequestWorkflow, default: HandleCustomerRequestWorkflow })).toMatchObject({ ok: true });
  });

  it('asks for the class name the file gives', () => {
    expect(() => compileModule({ HandleCustomerRequestWorkflow }, '/work/shop/dev/cloud/src/workflows/refund.ts'))
      .toThrow('The workflow file "dev/cloud/src/workflows/refund.ts" exports the class "HandleCustomerRequestWorkflow"; a workflow named "refund" is the class "RefundWorkflow".');
  });

  it.each(['Refund', 'refund-', 're_fund', 'a'.repeat(61)])('refuses the file name %s', (name) => {
    expect(() => compileModule({ HandleCustomerRequestWorkflow }, `/work/shop/dev/cloud/src/workflows/${name}.ts`))
      .toThrow(`The workflow file "dev/cloud/src/workflows/${name}.ts" has an invalid name; a workflow name is 1 to 60 lowercase letters, digits or dashes that never start or end with a dash.`);
  });

  it('asks for a state schema', () => {
    expect(refusal({ statics: { stateSchema: undefined } })).toThrow(`${FILE_TEXT} declares no static stateSchema; declare one z.object({...}).`);
  });

  it.each<[string, unknown]>([
    ['a string', z.string()],
    ['a record', z.record(z.string(), z.string())],
    ['a list', z.array(z.object({}))],
    ['a union of objects', z.union([z.object({ a: z.string() }), z.object({ b: z.string() })])],
    ['a join of which one side has a description', z.object({ a: z.string() }).describe('one side').and(z.object({ b: z.string() }))],
    ['a value without JSON Schema', { safeParse: () => undefined }],
  ])('refuses a state that is %s', (_label, state) => {
    expect(refusal({ state })).toThrow(`${FILE_TEXT} declares a stateSchema that is not a z.object({...}).`);
  });

  it('refuses a state that JSON cannot hold', () => {
    expect(refusal({ state: z.object({ at: z.date() }) }))
      .toThrow(`${FILE_TEXT} declares a stateSchema that cannot be stored as JSON: Date cannot be represented in JSON Schema. Use strings, numbers, booleans, arrays and objects.`);
  });

  it('refuses a state with a regular expression that means something else without its flags', () => {
    expect(refusal({ state: z.object({ currency: z.string().regex(/^[a-z]{3}$/i) }) }))
      .toThrow(`${FILE_TEXT} declares a stateSchema with the regular expression /^[a-z]{3}$/i, and JSON Schema cannot hold its flags. Write it without the flags i, m, s, v, and y, for example [A-Za-z] for a letter of either case.`);
  });

  it.each([['LATEST', '"LATEST"'], [undefined, 'undefined'], [{}, 'object']])('refuses the upgrade policy %s', (value, text) => {
    expect(refusal({ statics: { upgradePolicy: value } }))
      .toThrow(`${FILE_TEXT} declares the upgradePolicy ${text}; use WaldeWorkflow.PINNED or WaldeWorkflow.UPGRADE_BY_NAME.`);
  });

  it('limits the steps and the transitions', () => {
    const steps = Object.fromEntries(Array.from({ length: 101 }, (_unused, index) => [`step${index}`, WaldeStep.of(Classify)]));
    const twoSteps = { a: WaldeStep.of(Classify), b: WaldeStep.of(Classify) };

    expect(refusal({ steps })).toThrow(`${FILE_TEXT} declares 101 steps, exceeding the limit of 100.`);
    expect(refusal({
      steps: twoSteps,
      transitions: ({ a, b }) => [WaldeTransition.start(a), ...Array.from({ length: 101 }, () => WaldeTransition.from(a, b).toEnd())],
    })).toThrow(`${FILE_TEXT} declares 202 transitions, exceeding the limit of 200.`);
  });

  it('limits the size of the definition, in bytes', () => {
    const state = z.object({ message: z.string().describe('è'.repeat(MAX_WORKFLOW_DEFINITION_BYTES / 2)) });
    const result = compile({ ...oneStep(z.object({ message: z.string() }), z.object({}), state) });

    expect(result).toMatchObject({ ok: false });
    expect((result as { refusal: string }).refusal)
      .toMatch(/^The workflow file "dev\/cloud\/src\/workflows\/handle-customer-request\.ts" compiles to a definition of 26\d{4} bytes, exceeding the limit of 262144\.$/);
  });

  it('limits how deep the definition nests', () => {
    /** The state with lists inside each other, whose innermost schema is at the given level of the definition. */
    const nestedTo = (level: number): WorkflowCompilation => {
      let list: z.ZodType = z.string();
      // The definition, the state schema, its properties and the field take the first four levels.
      for (let current = level; current > 4; current -= 1) {
        list = z.array(list);
      }
      return compile({ ...oneStep(z.object({ message: z.string() }), z.object({}), z.object({ message: z.string(), list })) });
    };

    expect(nestedTo(MAX_WORKFLOW_DEFINITION_DEPTH)).toMatchObject({ ok: true });
    expect(nestedTo(MAX_WORKFLOW_DEFINITION_DEPTH + 1)).toEqual({ ok: false, refusal: `${FILE_TEXT} compiles to a definition nested deeper than 100 levels.` });
  });

  it.each<[string, WorkflowParts, string]>([
    ['transitions(...) throws', { transitions: () => { throw new Error('No table.'); } }, 'No table.'],
    ['a condition throws', withCondition(() => { throw new Error('no state'); }), 'no state.'],
    ['steps is no object', { members: { steps: null } }, 'steps must be an object of WaldeStep.of(...).'],
    ['transitions(...) returns no list', { transitions: () => undefined }, 'transitions(...) must return a list of rows built with WaldeTransition.'],
    ['a row leads nowhere', { transitions: ({ classify }) => [WaldeTransition.start(classify), WaldeTransition.from(classify)] },
      'transitions(...) must return a list of rows built with WaldeTransition.'],
  ])('says why it could not be compiled when %s', (_label, parts, message) => {
    expect(refusal(parts)).toThrow(`${FILE_TEXT} could not be compiled: ${message}`);
  });

  it('refuses one step under two keys, which no row could tell apart', () => {
    const step = WaldeStep.of(Classify);

    expect(refusal({ steps: { a: step, b: step } }))
      .toThrow(`${FILE_TEXT} could not be compiled: the steps "a" and "b" are the same WaldeStep; build one for each.`);
  });
});

describe('CompileWorkflow, the problems of the graph', () => {
  it.each(['1st', 'with-dash', 'a'.repeat(65), 'with_line', ''])('refuses the step key "%s"', (key) => {
    expect(problemsOf({ steps: { [key]: WaldeStep.of(Classify) } }))
      .toEqual([`The step key "${key}" is invalid; use a letter followed by up to 63 letters or digits.`]);
  });

  it('refuses a step that WaldeStep did not build', () => {
    expect(problemsOf({ steps: { classify: WaldeStep.of(Classify), raw: Classify } })).toEqual(['The step "raw" is not built with one of the methods of WaldeStep, such as WaldeStep.of(...).']);
  });

  it('refuses a class no task file exports', () => {
    class ReplyByMail extends NotifyOwner {}

    expect(problemsOf({ steps: { reply: WaldeStep.of(ReplyByMail) } }))
      .toEqual(['The step "reply" uses the class "ReplyByMail", which no file of dev/cloud/src/tasks, dev/cloud/src/apis or dev/cloud/src/steps exports.']);
  });

  it('refuses a task that does not say what it returns', () => {
    expect(problemsOf(oneStep(z.object({}), undefined)))
      .toEqual(['The step "work" uses the task "do-work", which declares no outputSchema; a step declares what it returns.']);
  });

  it.each<[string, unknown, unknown, string]>([
    ['WaldeInput.unknown()', WaldeInput.unknown(), z.object({}), 'inputSchema'],
    ['a string', z.string(), z.object({}), 'inputSchema'],
    ['a record', z.object({}), z.record(z.string(), z.string()), 'outputSchema'],
    ['WaldeInput.none() as an output', z.object({}), WaldeInput.none(), 'outputSchema'],
  ])('refuses %s', (_label, input, output, member) => {
    expect(problemsOf(oneStep(input, output)))
      .toEqual([`The task "do-work" of the step "work" declares an ${member} that is not a z.object({...}).`]);
  });

  it('check 1: refuses a field the state does not declare, or declares as another type', () => {
    expect(problemsOf(oneStep(z.object({ message: z.string(), total: z.number() }), z.object({}))))
      .toEqual(['The step "work" reads "total", which the state does not declare.']);
    expect(problemsOf(oneStep(z.object({ items: z.array(z.string()) }), z.object({}), z.object({ items: z.string() }))))
      .toEqual(['The step "work" reads "items" as array of string; the state declares it as string.']);
    expect(problemsOf(oneStep(z.object({ message: z.number().optional() }), z.object({}))))
      .toEqual(['The step "work" reads "message" as number; the state declares it as string.']);
  });

  it('check 2: refuses an optional field that a path does not write', () => {
    const parts: WorkflowParts = {
      steps: { classify: WaldeStep.of(Classify), notify: WaldeStep.of(NotifyOwner), createOrder: WaldeStep.of(CreateOrder) },
      transitions: ({ classify, notify, createOrder }) => [
        WaldeTransition.start(notify),
        WaldeTransition.from(notify).to(classify).when((s) => s.message.isNotEmpty()),
        WaldeTransition.from(notify, classify).to(createOrder),
        WaldeTransition.from(createOrder).toEnd(),
      ],
    };

    expect(problemsOf(parts)).toEqual(['The step "createOrder" reads "items", which is optional in the state and not written on the path notify → createOrder.']);
  });

  it('check 2: does not count an optional output, nor a condition, as written', () => {
    const Maybe = taskClass(z.object({}), z.object({ orderId: z.string().optional() }));
    const Read = taskClass(z.object({ orderId: z.string() }), z.object({}));
    const parts: WorkflowParts = {
      steps: { maybe: WaldeStep.of(Maybe), read: WaldeStep.of(Read) },
      tasks: [{ taskClass: Maybe, name: 'maybe' }, { taskClass: Read, name: 'read' }],
      transitions: ({ maybe, read }) => [
        WaldeTransition.start(maybe),
        WaldeTransition.from(maybe).to(read).when((s) => s.orderId.isNotEmpty()),
        WaldeTransition.from(maybe, read).toEnd(),
      ],
    };

    expect(problemsOf(parts)).toEqual(['The step "read" reads "orderId", which is optional in the state and not written on the path maybe → read.']);
  });

  it('checks 3 and 4 and the rows of each step', () => {
    const parts: WorkflowParts = {
      steps: Object.fromEntries(['a', 'b', 'c', 'd'].map((key) => [key, WaldeStep.of(NotifyOwner)])),
      transitions: ({ a, b, c }) => [
        WaldeTransition.start(a),
        WaldeTransition.from(a).to(b),
        WaldeTransition.from(a).toEnd().when((s) => s.message.isEmpty()),
        WaldeTransition.from(b).to(c).when((s) => s.message.isEmpty()),
        WaldeTransition.from(c).to(b),
      ],
    };

    expect(problemsOf(parts)).toEqual([
      'The step "a" has a transition without when(...) before its last one; the rows after it never match.',
      'The step "b" has no transition without when(...); a run stops there when no condition matches.',
      'The step "b" cannot reach an end. Give it a path to toEnd() or toEscalate(...).',
      'The step "c" cannot reach an end. Give it a path to toEnd() or toEscalate(...).',
      'The step "d" has no outgoing transition.',
    ]);
  });

  it('asks for exactly one start', () => {
    const rows = (starts: number): WorkflowParts => ({
      transitions: ({ classify }) => [
        ...Array.from({ length: starts }, () => WaldeTransition.start(classify)), WaldeTransition.from(classify).toEnd(),
      ],
    });

    expect(problemsOf(rows(0))).toEqual(['transitions(...) must return exactly one WaldeTransition.start(...); found 0.']);
    expect(problemsOf(rows(2))).toEqual(['transitions(...) must return exactly one WaldeTransition.start(...); found 2.']);
  });

  it('names a step that is not in steps once, and no problem that follows from it', () => {
    const foreign = WaldeStep.of(Classify);

    expect(problemsOf({
      transitions: ({ classify }) => [
        WaldeTransition.start(classify), WaldeTransition.from(classify).to(foreign), WaldeTransition.from(foreign).toEnd(),
      ],
    })).toEqual(['A transition refers to a step that is not in steps.']);
    expect(problemsOf({ transitions: ({ classify }) => [WaldeTransition.start(foreign), WaldeTransition.from(classify).toEnd()] }))
      .toEqual(['A transition refers to a step that is not in steps.']);
    expect(problemsOf({ transitions: ({ classify, missing }) => [WaldeTransition.start(classify), WaldeTransition.from(classify).to(missing)] }))
      .toEqual(['A transition refers to a step that is not in steps.']);
  });

  it.each<[string, (s: never) => unknown, readonly string[]]>([
    ['is a value of JavaScript', ((s: { message: unknown }) => s.message === 'x') as never,
      ['A condition of the step "classify" returned boolean; return a comparison such as s.<field>.equals(...).']],
    ['loses a comparison', ((s: any) => s.message.isEmpty() && s.items.isEmpty()) as never,
      ['A condition of the step "classify" records a comparison it does not use. Combine comparisons with .and(...) and .or(...), not with && and ||.']],
    ['reads fields that are not there', ((s: any) => s.mesage.isEmpty().and(s.items.first.isEmpty())) as never,
      ['A condition of the step "classify" reads "mesage", which the state does not declare.',
        'A condition of the step "classify" reads "items.first", which the state does not declare.']],
    ['uses a method the field does not offer', ((s: any) => s.items.equals('x')) as never,
      ['A condition of the step "classify" uses equals on "items", which is array.']],
    ['compares with a value the field cannot have', ((s: any) => s.category.equals('ordr')) as never,
      ['A condition of the step "classify" compares "category" with "ordr"; the state declares it as "order", "complaint" or "question".']],
  ])('refuses a condition that %s', (_label, condition, messages) => {
    expect(problemsOf(withCondition(condition))).toEqual(messages);
  });

  it('reports the condition of a row that leaves several steps once, with the first of them', () => {
    expect(problemsOf({
      steps: { a: WaldeStep.of(Classify), b: WaldeStep.of(Classify) },
      transitions: ({ a, b }) => [
        WaldeTransition.start(a),
        WaldeTransition.from(a, b).to(b).when((s) => s.nothing.isEmpty()),
        WaldeTransition.from(a, b).toEnd(),
      ],
    })).toEqual(['A condition of the step "a" reads "nothing", which the state does not declare.']);
  });

  it.each<[unknown, string]>([
    [undefined, 'no reason'],
    [null, 'no reason'],
    ['', 'no reason'],
    [' \t ', 'no reason'],
    ['one line\nand another', 'a reason with line breaks'],
    ['one line\rand another', 'a reason with line breaks'],
    ['one line\u2028and another', 'a reason with line breaks'],
    ['one line\u2029and another', 'a reason with line breaks'],
    ['one line\n', 'a reason with line breaks'],
    ['x'.repeat(501), 'a reason of 501 characters'],
    [7, 'a reason of type number'],
    [['a reason'], 'a reason of type array'],
    [{ text: 'a reason' }, 'a reason of type object'],
    [(s: { message: string }) => s.message, 'a reason of type function'],
  ])('refuses the reason %# of toEscalate, which is no text a person can read on one line', (reason, problem) => {
    expect(problemsOf({
      transitions: ({ classify }) => [WaldeTransition.start(classify), WaldeTransition.from(classify).toEscalate(reason as string)],
    })).toEqual([
      `The step "classify" ends with toEscalate(...) and ${problem}; give one line of 1 to 500 characters that says why a person must take over.`,
    ]);
  });

  it('reports the reason of a row that leaves several steps once, with the first of them, and beside a wrong condition', () => {
    expect(problemsOf({
      steps: { a: WaldeStep.of(Classify), b: WaldeStep.of(Classify) },
      transitions: ({ a, b }) => [
        WaldeTransition.start(a),
        WaldeTransition.from(a, b).toEscalate('').when((s) => s.nothing.isEmpty()),
        WaldeTransition.from(a).to(b),
        WaldeTransition.from(b).toEnd(),
      ],
    })).toEqual([
      'A condition of the step "a" reads "nothing", which the state does not declare.',
      'The step "a" ends with toEscalate(...) and no reason; give one line of 1 to 500 characters that says why a person must take over.',
    ]);
  });

  it('collects every problem: those of the steps, of the graph, and of the table', () => {
    const parts = oneStep(z.object({ total: z.number() }), z.object({}));

    expect(problemsOf({
      ...parts,
      transitions: ({ work }) => [
        WaldeTransition.start(work),
        WaldeTransition.from(work).to(work).when((s) => s.total.equals(1)),
        WaldeTransition.from(work).to(work),
      ],
    })).toEqual([
      'The step "work" reads "total", which the state does not declare.',
      'The step "work" cannot reach an end. Give it a path to toEnd() or toEscalate(...).',
      'A condition of the step "work" reads "total", which the state does not declare.',
    ]);
  });
});

describe('CompileWorkflow, its warnings', () => {
  const name = 'The workflow "handle-customer-request"';

  it('says that a type could not be compared', () => {
    const expected = [`${name}: the type of "at" read by the step "work" could not be checked.`];
    const state = z.object({ at: z.string(), message: z.string() });

    // The schema of the step has no JSON Schema for a date, so the field of the export is open.
    expect(warningsOf(oneStep(z.object({ at: z.coerce.date(), message: z.string() }), z.object({}), state))).toEqual(expected);
    expect(warningsOf(oneStep(z.object({ at: z.string() }), z.object({}), z.object({ at: z.any() })))).toEqual(expected);
    expect(warningsOf(oneStep(z.object({ at: z.any() }), z.object({}), state))).toEqual([]);
  });

  it('says that an optional input never arrives, and that an output is dropped', () => {
    const result = compile(oneStep(z.object({ note: z.string().optional() }), z.object({ score: z.number(), orderId: z.string() })));

    expect(result).toMatchObject({
      ok: true,
      workflow: { steps: [{ reads: [], writes: ['orderId'] }] },
      warnings: [
        `${name}: the step "work" can read "note", which the state does not declare, so it never receives it.`,
        `${name}: the step "work" returns "score", which the state does not declare, so no later step can read it.`,
      ],
    });
  });

  it('says that a timeout is longer than the task may run, but not that it is as long', () => {
    const withTimeout = (timeout: '30s' | '31s' | '10m'): WorkflowParts => ({ steps: { createOrder: WaldeStep.of(NotifyOwner).timeout(timeout) } });
    const warning = (timeout: string): string =>
      `${name}: the step "createOrder" has a timeout of ${timeout}, but its task "notify-owner" stops after 30s. Raise the timeout of the task's runtime.`;

    expect(warningsOf(withTimeout('30s'))).toEqual([]);
    expect(warningsOf(withTimeout('31s'))).toEqual([warning('31s')]);
    expect(warningsOf(withTimeout('10m'))).toEqual([warning('10m')]);
  });

  it('says that no path reaches a step', () => {
    expect(warningsOf({ steps: { a: WaldeStep.of(NotifyOwner), b: WaldeStep.of(NotifyOwner) } }))
      .toEqual([`${name}: no path from the start reaches the step "b".`]);
  });
});
