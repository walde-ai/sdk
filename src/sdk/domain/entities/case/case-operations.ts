import type { BlockedExecution, ReleaseBlockedParams, ReleasedExecution } from './blocked-execution';
import type { SiteVersionRef } from './site-version';
import type { CustomerDeletionParams, StartedCustomerDeletion, WaldeCustomerDeletion } from './customer-deletion';
import type { StartedExecution, StartExecutionOnNewCaseParams, StartExecutionParams } from './started-execution';
import type { CasePerson, CaseResolution, CaseStatus, CaseUser, WaldeCase, WaldeCaseWorkflow } from './walde-case';
import type { CaseChannel, WaldeCaseEvent } from './walde-case-event';
import type { CaseConnectorCallReference, WaldeCaseConnectorCall, WaldeCaseConnectorCallDetails } from './walde-case-connector-call';
import type { WaldeCaseAttempt, WaldeCaseExecution, WaldeCaseRequest, WaldeCaseState, WaldeCaseTransition } from './walde-case-execution';
import type { OpenedCaseFile, StartedCaseUpload, WaldeCaseFile } from './walde-case-file';
import type { WaldeCaseEventPage, WaldeCasePage } from './walde-case-page';
import type { WaldeCaseTranscriptPage } from './walde-case-transcript';

/** Where a page starts and how many entries it has at most. An empty cursor is the first page. */
export interface CasePageParams {
  readonly limit?: number;
  readonly cursor?: string;
}

/** The filters of a list. A case is listed when all that are given match it. */
export interface CaseListParams extends CasePageParams {
  readonly status?: CaseStatus | readonly CaseStatus[];
  /** A category, with everything below it. */
  readonly category?: string;
  readonly tags?: Readonly<Record<string, string>>;
  readonly workflow?: string;
  /** `me` is the user of the credentials. */
  readonly assignee?: CaseUser | 'me';
  readonly requester?: CaseUser | { readonly external: string };
}

export interface CaseEventsParams extends CasePageParams {
  readonly channel?: CaseChannel;
  /** `oldest` first unless given. */
  readonly order?: 'oldest' | 'newest';
}

/** Names a run of the case. Without it, the latest one is meant. */
export interface CaseRunParams {
  readonly executionId?: string;
}

export interface CasePauseParams extends CaseRunParams {
  /** One line, which stands on the case for as long as the run is paused. */
  readonly reason: string;
}

export interface CaseRestoreParams {
  /** An attempt of the step that the run goes back to. Its id names the run too. */
  readonly attemptId: string;
  /**
   * The `latestSeq` of the run that you have shown to a person. When the run
   * has changed since, nothing happens and the reason is `busy`. Without it,
   * a request that is sent twice can restore twice.
   */
  readonly latestSeq?: number;
}

export interface CaseMoveParams extends CaseRunParams {
  /**
   * The `latestSeq` of the run as you have shown it to a person. A run that
   * changed since is refused with `busy`, so nobody agrees to one run and
   * moves another.
   */
  readonly latestSeq: number;
  /** Whether the run goes on after the move, or stays paused. */
  readonly resume: boolean;
}

export interface CaseCommentParams {
  readonly text: string;
  /** A `note` unless given. */
  readonly kind?: 'note' | 'decision' | 'problem';
}

/** One change of the title, the category or the tags of a case. */
export type CaseDetailChange =
  | { readonly kind: 'title'; readonly title: string }
  | { readonly kind: 'category'; readonly category: string }
  /** Adds the tag, or replaces the value it has. */
  | { readonly kind: 'set-tag'; readonly key: string; readonly value: string }
  | { readonly kind: 'remove-tag'; readonly key: string };

/** A case that waits or needs a person says why. */
export type CaseStatusParams =
  | { readonly status: 'in-work' }
  | { readonly status: 'pending' | 'escalated'; readonly reason: string };

export interface CaseResolutionParams {
  readonly resolution: CaseResolution;
  readonly note?: string;
  /**
   * The run that was active when you showed the case to a person, or null
   * when none was. When another run is active by now, nothing happens and the
   * reason is `execution-active`. Without it, whatever run is active is
   * cancelled.
   */
  readonly activeExecutionId?: string | null;
}

export interface CasePayloadParams {
  readonly attemptId: string;
  readonly part: 'input' | 'output';
}

/** The pages of a transcript are cut by their size, so it takes no limit. */
export interface CaseTranscriptParams {
  readonly attemptId: string;
  readonly cursor?: string;
}

/** What an operation takes beside its name, and what it answers. */
export interface CaseOperation<Members extends object, Answer> {
  readonly members: Members;
  readonly answer: Answer;
}

type NoMembers = Readonly<Record<string, never>>;

/** The platform tells a repeated start by its id, so no start goes without one. */
export type Identified<Params> = Params & { readonly requestId: string };

/** The operations on the cases of a site, by name. */
export interface SiteCaseOperations {
  readonly list: CaseOperation<CaseListParams, WaldeCasePage<WaldeCase>>;
  readonly categories: CaseOperation<NoMembers, { readonly paths: readonly string[] }>;
  readonly people: CaseOperation<NoMembers, { readonly items: readonly CasePerson[] }>;
  readonly workflows: CaseOperation<NoMembers, { readonly items: readonly WaldeCaseWorkflow[] }>;
  readonly 'start-execution': CaseOperation<Identified<StartExecutionOnNewCaseParams>, StartedExecution>;
  readonly blocked: CaseOperation<SiteVersionRef & CasePageParams, WaldeCasePage<BlockedExecution>>;
  readonly 'release-blocked': CaseOperation<SiteVersionRef & Omit<ReleaseBlockedParams, 'version'>, WaldeCasePage<ReleasedExecution>>;
  readonly 'delete-customer': CaseOperation<CustomerDeletionParams, StartedCustomerDeletion>;
  readonly 'customer-deletion': CaseOperation<{ readonly id: string }, WaldeCustomerDeletion>;
}

/** The operations on one case, by name. */
export interface OneCaseOperations {
  readonly get: CaseOperation<NoMembers, WaldeCase>;
  readonly events: CaseOperation<CaseEventsParams, WaldeCaseEventPage>;
  readonly request: CaseOperation<CaseRunParams, WaldeCaseRequest>;
  readonly files: CaseOperation<NoMembers, { readonly items: readonly WaldeCaseFile[] }>;
  readonly 'open-file': CaseOperation<{ readonly fileId: string }, OpenedCaseFile>;
  readonly execution: CaseOperation<CaseRunParams, WaldeCaseExecution>;
  readonly attempts: CaseOperation<CaseRunParams & CasePageParams & { readonly step?: string }, WaldeCasePage<WaldeCaseAttempt>>;
  readonly transitions: CaseOperation<CaseRunParams & CasePageParams, WaldeCasePage<WaldeCaseTransition>>;
  readonly payload: CaseOperation<CaseRunParams & CasePayloadParams, { readonly value: unknown }>;
  readonly 'connector-calls': CaseOperation<CasePageParams & { readonly attemptId: string }, WaldeCasePage<WaldeCaseConnectorCall>>;
  readonly 'connector-call': CaseOperation<CaseConnectorCallReference, WaldeCaseConnectorCallDetails>;
  readonly transcript: CaseOperation<CaseTranscriptParams, WaldeCaseTranscriptPage>;
  readonly 'latest-state': CaseOperation<NoMembers, WaldeCaseState>;
  readonly comment: CaseOperation<CaseCommentParams, WaldeCaseEvent>;
  readonly 'retract-comment': CaseOperation<{ readonly commentId: string; readonly at: string }, WaldeCaseEvent>;
  readonly edit: CaseOperation<{ readonly changes: readonly CaseDetailChange[] }, WaldeCase>;
  readonly 'start-upload': CaseOperation<
    { readonly name: string; readonly contentType: string; readonly sizeBytes: number },
    StartedCaseUpload
  >;
  readonly 'attach-file': CaseOperation<{ readonly fileId: string; readonly name: string }, WaldeCaseFile>;
  readonly take: CaseOperation<NoMembers, WaldeCase>;
  readonly assign: CaseOperation<{ readonly user: CaseUser }, WaldeCase>;
  readonly 'set-status': CaseOperation<CaseStatusParams, WaldeCase>;
  readonly resolve: CaseOperation<CaseResolutionParams, WaldeCase>;
  readonly reopen: CaseOperation<{ readonly reason: string }, WaldeCase>;
  readonly delete: CaseOperation<NoMembers, Pick<WaldeCase, 'id' | 'reference'>>;
  readonly 'start-execution': CaseOperation<Identified<StartExecutionParams>, StartedExecution>;
  readonly pause: CaseOperation<CasePauseParams, WaldeCase>;
  readonly resume: CaseOperation<CaseRunParams, WaldeCase>;
  readonly cancel: CaseOperation<CaseRunParams, WaldeCase>;
  readonly restore: CaseOperation<CaseRestoreParams, WaldeCase>;
  readonly move: CaseOperation<CaseMoveParams, WaldeCase>;
}
