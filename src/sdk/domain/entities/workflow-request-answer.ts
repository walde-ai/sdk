/** What a person says to the question before the start of a workflow. */
export type WorkflowRequestAnswer = 'yes' | 'no';

/**
 * What became of the answer. `uncertain`: nobody knows yet whether the run
 * exists, and the same answer again finds out.
 */
export type WorkflowRequestAnswerOutcome =
  | { readonly status: 'started'; readonly case: { readonly caseId: string; readonly reference: number; readonly siteId: string } }
  | { readonly status: 'not-started' }
  | { readonly status: 'uncertain' };

/** Which question of which conversation is answered. */
export interface AnswerWorkflowRequestInput {
  readonly chatId: string;
  readonly requestId: string;
  readonly answer: WorkflowRequestAnswer;
}
