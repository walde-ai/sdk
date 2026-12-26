import type { CaseUser, WaldeCase } from './walde-case';

/** What every start of a workflow says. */
export interface StartExecutionParams {
  /** The name of the workflow. Its current version runs. */
  readonly workflow: string;
  /**
   * The state that the run begins with. It must be complete and valid for the
   * workflow: defaults are filled, and a field that the workflow does not
   * declare is refused.
   */
  readonly state: Readonly<Record<string, unknown>>;
  /**
   * Makes a start safe to repeat: for 30 days, the same id on the same
   * workflow answers the run it started first. 1 to 64 letters, digits, `-`
   * or `_`. Without it every `resolve()` starts a run of its own.
   */
  readonly requestId?: string;
}

/** A start that opens a case. What is given here wins over the `opening` of the workflow. */
export interface StartExecutionOnNewCaseParams extends StartExecutionParams {
  /** What the case is about, in a sentence. */
  readonly intent?: string;
  readonly title?: string;
  /** Who asked: a user, or a person outside of Walde, such as by an email address. */
  readonly requester?: CaseUser | { readonly external: string };
}

/** The run that a start began, with its case. */
export interface StartedExecution {
  readonly executionId: string;
  /** Whether an earlier start with the same `requestId` began this run. */
  readonly repeated: boolean;
  readonly case: WaldeCase;
}
