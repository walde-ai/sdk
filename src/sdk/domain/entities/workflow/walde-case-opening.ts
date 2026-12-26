import type { CaseUser } from '@/sdk/domain/entities/case/walde-case';

import type { WorkflowFieldReference, WorkflowStateReference } from './workflow-condition';

/**
 * How a case that a workflow opens introduces itself. Each member leads to
 * one field of the state a run begins with, as `s => s.subject` does, and
 * the platform reads that field at every start. A caller of the API can say
 * the same things itself, which wins.
 */
export interface WaldeCaseOpening<TState> {
  /** What the case is about, in full. Without it, the case says what started it. */
  readonly intent?: (state: WorkflowStateReference<TState>) => WorkflowFieldReference<string>;
  /** One line for lists. Without it, the start of the intent. */
  readonly title?: (state: WorkflowStateReference<TState>) => WorkflowFieldReference<string>;
  /**
   * Who the case is for: a text such as an email address names somebody
   * outside the site, and an object in the shape of `CaseUser` a person who
   * signs in. Without it, nobody, or the user who starts the run.
   */
  readonly requester?: (state: WorkflowStateReference<TState>) => WorkflowFieldReference<string> | WorkflowFieldReference<CaseUser>;
}

export type WaldeCaseOpeningMember = keyof WaldeCaseOpening<unknown>;

/** In the order of the definition. */
export const CASE_OPENING_MEMBERS: readonly WaldeCaseOpeningMember[] = Object.freeze(['intent', 'title', 'requester']);
