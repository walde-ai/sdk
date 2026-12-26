import type { WaldeCaseCategoriesClass } from '@/sdk/domain/entities/case/case-categories';
import type { WaldeInputSchema } from '@/sdk/domain/entities/task-input';
import type { WaldeConversationTrigger, WaldeEventTrigger, WaldeScheduleTrigger, WaldeWhatsAppTrigger } from '@/sdk/domain/entities/task-trigger';

import type { WaldeCaseOpening } from './walde-case-opening';
import type { WaldeWorkflowStep } from './walde-step';
import type { WaldeTransition } from './walde-transition';
import { type WaldeWorkflowVersionsFactory, workflowVersionsFactory } from './workflow-version-chain';

/** What happens to the runs of a workflow when a push publishes a new version of it. */
export type WorkflowUpgradePolicy = 'PINNED' | 'UPGRADE_BY_NAME';

/**
 * What `WaldeTrigger.schedule(...)`, `WaldeTrigger.event(...)`,
 * `WaldeTrigger.whatsapp(...)` or `WaldeTrigger.conversation(...)` answers.
 * The push compares what it delivers with the state, whatever its type here.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type WaldeWorkflowTrigger = WaldeScheduleTrigger<any> | WaldeEventTrigger<any> | WaldeWhatsAppTrigger | WaldeConversationTrigger<any>;

/**
 * Abstract base class of a workflow: the steps, the state they share, and the
 * transitions that say which step comes next.
 *
 * Extend it in `dev/cloud/src/workflows/<name>.ts`, one workflow per file, in
 * a class named after the file. A step reads the fields of the state that
 * have the names of its input fields, and writes its output fields under
 * theirs. `walde push` compiles the class into a definition, checks it, and
 * publishes it as a version that never changes. The class only builds the
 * graph: none of its code runs when the workflow does.
 */
export abstract class WaldeWorkflow<TState> {
  /** A run finishes on the version it started with. */
  static readonly PINNED = 'PINNED' as const;

  /**
   * A run moves to the newest version between two of its steps, when that
   * version still has the step that just ended and accepts the state. If not, it
   * stays on its own version.
   */
  static readonly UPGRADE_BY_NAME = 'UPGRADE_BY_NAME' as const;

  /** The schema of the state, one `z.object({...})` that JSON can hold. Every workflow sets it, or `versions` in its place. */
  // The state of a subclass is not known here: a static member cannot name TState.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  static readonly stateSchema: WaldeInputSchema<any>;

  /**
   * The forms that the state has had, in place of `stateSchema` once there is
   * a second one: `static readonly versions = WaldeWorkflow.versions(Newest, Older)`.
   * The first class describes the state of today. Each older one says how its
   * state becomes one of the class above, so that a run can move.
   *
   * A workflow needs a new class when its state schema changes, and when a
   * step is renamed or removed.
   */
  static readonly versions: WaldeWorkflowVersionsFactory = workflowVersionsFactory;

  /**
   * `WaldeWorkflow.PINNED` unless the workflow sets another one. The policy of
   * the newest version decides for the runs of every version.
   */
  static readonly upgradePolicy: WorkflowUpgradePolicy = WaldeWorkflow.PINNED;

  /** The class `dev/cloud/src/cases/categories.ts` exports, which lists what `defaultCategory` may be. */
  static readonly categories: WaldeCaseCategoriesClass | null = null;

  /**
   * The category of every case a start of this workflow opens: one of the
   * paths of `categories`. The case has none when it is left out, and a run
   * that starts on an existing case leaves its category as it is.
   */
  static readonly defaultCategory: string | null = null;

  /**
   * What starts a run beside `startExecution`: at most ten schedules, events,
   * WhatsApp commands and requests in a conversation, of which there is one
   * at most. The input of a schedule, the payload of an event, a WhatsApp
   * message and a request fill the fields of the state that have the same
   * names.
   */
  readonly triggers?: readonly WaldeWorkflowTrigger[];

  /** Which fields of the state introduce the case that a run opens. */
  readonly opening?: WaldeCaseOpening<TState>;

  /** The steps by key: a letter, then up to 63 letters or digits. */
  abstract readonly steps: Readonly<Record<string, WaldeWorkflowStep>>;

  /**
   * One `WaldeTransition.start(...)` and the rows that leave each step. Of the
   * rows of a step the first whose condition holds is taken, so its last row
   * has none. Declare the return type: it types the state inside `when`.
   */
  abstract transitions(steps: this['steps']): readonly WaldeTransition<TState>[];
}

/** The class of a concrete workflow, which the push creates without arguments. */
export type WaldeWorkflowClass = (new () => WaldeWorkflow<unknown>) & {
  readonly stateSchema?: unknown;
  readonly versions?: unknown;
  readonly upgradePolicy?: unknown;
  readonly categories?: unknown;
  readonly defaultCategory?: unknown;
};

/** Whether a value is a class that extends `WaldeWorkflow`. */
export function isWaldeWorkflowClass(value: unknown): value is WaldeWorkflowClass {
  return typeof value === 'function'
    && (value as { prototype?: unknown }).prototype instanceof WaldeWorkflow;
}
