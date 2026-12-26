import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { WaldeDuration } from '@/sdk/domain/entities/walde-duration';

import type { Retry } from './retry';
import type { WorkflowCondition, WorkflowStateReference } from './workflow-condition';

/**
 * The brand of a value `WaldeStep` built. It is a registered symbol, so a
 * step is recognized whichever copy of the SDK built it.
 */
export const WORKFLOW_STEP_BRAND: unique symbol = Symbol.for('walde.workflow.step');

/** What a class must declare to run as a step: the input it takes and the output it returns. */
export interface WaldeStepDeclaration<TInput, TOutput> {
  readonly inputSchema: WaldeInputSchema<TInput>;
  readonly outputSchema: WaldeInputSchema<TOutput>;
}

/**
 * A class `WaldeStep.of` accepts, created without arguments. It asks only for
 * the two schemas, so a class that is no `WaldeTask` can fit too; the push
 * refuses one that no task file of the project exports.
 */
export type WaldeStepClass<TInput, TOutput> = new () => WaldeStepDeclaration<TInput, TOutput>;

/** What a workflow says about a step beside its work. A member is absent until its method is called. */
export interface WaldeStepOptions {
  readonly timeout?: WaldeDuration;
  readonly retry?: Retry;
  readonly repeatOnChange?: true;
}

/** What a workflow can say about a wait. */
export type WaldeWaitStepOptions = Pick<WaldeStepOptions, 'repeatOnChange'>;

/** Names a list of the state, such as `s => s.items`. The push runs it once and checks the path; a workflow never does. */
// A class field cannot know the state its workflow declares. An annotated parameter fits `any` and is checked by the editor.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WorkflowListCallback = (state: any) => any;

/** What `collectInto` was given. */
export interface WaldeStepCollection {
  readonly list: WorkflowListCallback;
  /** Which results become elements, or null for all of them. */
  readonly when: ((result: never) => WorkflowCondition) | null;
}

/** Names a time of the state, such as `s => s.pickupAt`. The push runs it once and checks the path, as it does for a list. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WorkflowTimeCallback = (state: any) => any;

/** What ends a wait: the time since its start, or a time that the state holds. The push checks the values. */
export type WaldeWait =
  | { readonly kind: 'duration'; readonly duration: WaldeDuration }
  | { readonly kind: 'until'; readonly time: WorkflowTimeCallback };

/** What makes a step run once for each item of a list. The push checks the values. */
export interface WaldeStepLoop {
  readonly list: WorkflowListCallback;
  /** Null when nothing of the results enters the state. */
  readonly collect: WaldeStepCollection | null;
}

/**
 * One step of a workflow: the task that does its work. A step names no other
 * step and no field of the state: it reads the state fields that have the
 * names of its input fields, and writes its output fields under theirs.
 *
 * The instance is frozen and compared by identity, so a workflow may use one
 * task in several steps, each built with its own `WaldeStep.of(...)`.
 */
// A workflow holds steps of every input and output, which only `any` accepts.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class WaldeStep<TInput = any, TOutput = any> {
  readonly [WORKFLOW_STEP_BRAND] = true as const;

  /** What kind of work the step does. */
  readonly kind = 'task' as const;

  protected constructor(
    /** The class of the task that runs. */
    readonly task: WaldeStepClass<TInput, TOutput>,
    /** The list the step runs over, or null for a step that runs once. */
    readonly loop: WaldeStepLoop | null = null,
    /** What `timeout`, `retry` and `repeatOnChange` were given. The push checks the values. */
    readonly options: WaldeStepOptions = Object.freeze({}),
  ) {
    Object.freeze(this);
  }

  /** A step that runs a task. The task declares `outputSchema`; one without it does not compile here. */
  static of<TInput, TOutput>(task: WaldeStepClass<TInput, TOutput>): WaldeStep<TInput, TOutput> {
    return new WaldeStep(task);
  }

  /**
   * A step that runs a task once for each item of a list of the state, one
   * after another. The task handles one item: it receives the fields of the
   * item under their names, or the whole item as `item`, and every other
   * input field from the state. Each item has its own attempts and its own
   * `event.id`. An item that fails for good ends the loop, and the step takes
   * its row for a failure. An empty list counts as a success. A list has at
   * most 1,000 items. An agent step works in a loop too, with a new run of the
   * agent for each item; one that talks with a person does not, and neither
   * does a callback step or a human step.
   */
  static forEach<TInput, TOutput>(list: WorkflowListCallback, task: WaldeStepClass<TInput, TOutput>): WaldeForEachStep<TInput, TOutput> {
    return new WaldeForEachStep(task, Object.freeze({ list, collect: null }));
  }

  /**
   * A step that runs nothing and ends after this time, from `'1s'` to
   * `'365d'`, counted from the moment the run reaches it. `'2d'` is 48 hours,
   * also across a change of the clocks. A run that waits uses no compute.
   */
  static wait(duration: WaldeDuration): WaldeWaitStep {
    return new WaldeWaitStep({ kind: 'duration', duration });
  }

  /**
   * A step that runs nothing and ends at a time that the state holds when the
   * run reaches the step. The field is a text with a date, a time and an
   * offset, as `new Date().toISOString()` writes it and
   * `z.iso.datetime({ offset: true })` accepts it. A time that has passed
   * ends the step at once. A field without such a time, or with one more than
   * 365 days ahead, fails it.
   */
  static waitUntil(time: WorkflowTimeCallback): WaldeWaitStep {
    return new WaldeWaitStep({ kind: 'until', time });
  }

  /**
   * This step with a limit for each of its attempts, from `'1s'` to
   * `'365d'`. The time counts from the moment the task receives the attempt.
   * When it is over, `this.context.signal` fires, and the attempt ends two
   * seconds later at the latest. The time of an agent step counts from the
   * start of its run and replaces the timeout of its profile. An agent that
   * talks with a person takes `'1m'` to `'30d'`. So does a human step, which
   * needs a timeout: it limits the wait for the reply. The last call wins.
   */
  timeout(duration: WaldeDuration): this {
    return this.withOptions({ timeout: duration });
  }

  /**
   * This step with a policy for the attempts that fail or time out. An agent
   * that talks with a person begins a new conversation in each attempt, so the
   * person is asked again; one that ran out of time is not repeated. The last
   * call wins.
   */
  retry(policy: Retry): this {
    return this.withOptions({ retry: policy });
  }

  /**
   * This step with the mark that it may run again when the person changes
   * their request in the conversation that started the run. A change is
   * accepted as long as only steps with the mark have started, and the run
   * then begins again at its first step. Leave the mark out for a step that
   * orders, pays or sends.
   */
  repeatOnChange(): this {
    return this.withOptions({ repeatOnChange: true });
  }

  /** A frozen copy with these options over the ones it has. A later kind of step keeps its own class and methods. */
  private withOptions(options: WaldeStepOptions): this {
    const members = { ...Object.getOwnPropertyDescriptors(this), options: { value: Object.freeze({ ...this.options, ...options }), enumerable: true } };
    return Object.freeze(Object.create(Object.getPrototypeOf(this) as object, members) as this);
  }

  /** This step over another loop, without the methods of its class. */
  protected withLoop(loop: WaldeStepLoop): WaldeStep<TInput, TOutput> {
    return new WaldeStep(this.task, Object.freeze(loop), this.options);
  }
}

/** A step over a list, which has not said yet what becomes of the results. As it is, none of them enters the state. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export class WaldeForEachStep<TInput = any, TOutput = any> extends WaldeStep<TInput, TOutput> {
  /** Such a step always has its list. */
  declare readonly loop: WaldeStepLoop;

  /**
   * This step with a list of the state that receives the results, or those
   * that `when` lets through, in the order of the items. An element has the
   * fields of the output that the list declares. It goes to the end of what
   * the list already holds, so a run that comes back to the loop adds to the
   * elements of the first time. Without `collectInto` nothing a loop returns
   * enters the state.
   */
  collectInto(list: WorkflowListCallback, when?: (result: WorkflowStateReference<TOutput>) => WorkflowCondition): WaldeStep<TInput, TOutput> {
    return this.withLoop({ ...this.loop, collect: Object.freeze({ list, when: when ?? null }) });
  }
}

/**
 * A step that runs no task and only waits, so it has no input, no output, no
 * timeout and no retries. It is no `WaldeStep`, most of whose methods it
 * cannot have.
 */
export class WaldeWaitStep {
  readonly [WORKFLOW_STEP_BRAND] = true as const;

  readonly kind = 'wait' as const;

  readonly wait: WaldeWait;

  constructor(
    wait: WaldeWait,
    /** What `repeatOnChange` has set. */
    readonly options: WaldeWaitStepOptions = Object.freeze({}),
  ) {
    this.wait = Object.freeze(wait);
    Object.freeze(this);
  }

  /**
   * This wait with the mark that it may begin again when the person changes
   * their request, as a step has it. A marked wait gives the person time for
   * a correction, and each change starts that time anew.
   */
  repeatOnChange(): WaldeWaitStep {
    return new WaldeWaitStep(this.wait, Object.freeze({ repeatOnChange: true }));
  }
}

/** What a workflow has as a step and a transition names. */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WaldeWorkflowStep = WaldeStep<any, any> | WaldeWaitStep;

/** Whether a value was built by `WaldeStep`, of this copy of the SDK or of another. */
export function isWaldeStep(value: unknown): value is WaldeWorkflowStep {
  return typeof value === 'object' && value !== null
    && (value as Record<symbol, unknown>)[WORKFLOW_STEP_BRAND] === true;
}

/** Whether a step only waits. Every other kind has a task. */
export function isWaldeWaitStep(step: WaldeWorkflowStep): step is WaldeWaitStep {
  return step.kind === 'wait';
}
