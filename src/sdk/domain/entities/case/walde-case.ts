/** A person: a user of Walde, or a user of one of the site's own pools. */
export type CaseUser =
  | { readonly scope: 'walde'; readonly userId: string }
  | { readonly scope: 'pool'; readonly pool: string; readonly userId: string };

/** A Walde user of the tenant, to show or to offer for a case. */
export interface CasePerson {
  readonly user: CaseUser;
  readonly name: string;
}

/** A workflow that the project has, or once had: `retired` when it left the project. The cases of a retired one stay. */
export interface WaldeCaseWorkflow {
  readonly name: string;
  readonly state: 'active' | 'retired';
  /** The version that a new run starts on. Of a retired one, the last it had. */
  readonly version: number;
}

export type CaseStatus = 'open' | 'in-work' | 'pending' | 'escalated' | 'resolved';

export type CaseResolution = 'completed' | 'duplicate' | 'cancelled' | 'no-action';

/** Who has the case: a run of a workflow, a person, or nobody. */
export type CaseAssignee =
  | { readonly kind: 'execution'; readonly executionId: string }
  | { readonly kind: 'user'; readonly user: CaseUser }
  | { readonly kind: 'nobody' };

/** Who the case is for: a person, somebody known by an address or a number only, or nobody. */
export type CaseRequester =
  | { readonly kind: 'user'; readonly user: CaseUser }
  | { readonly kind: 'external'; readonly identifier: string }
  | { readonly kind: 'none' };

/** A case of a site. */
export interface WaldeCase {
  readonly id: string;
  /** The number people use, which counts from 1 within a site. */
  readonly reference: number;
  readonly siteId: string;
  readonly title: string;
  readonly category: string | null;
  readonly status: CaseStatus;
  readonly statusReason: string | null;
  readonly statusSince: string;
  readonly resolution: CaseResolution | null;
  readonly resolvedAt: string | null;
  readonly assignee: CaseAssignee;
  readonly requester: CaseRequester;
  readonly tags: Readonly<Record<string, string>>;
  readonly latestExecution: {
    readonly executionId: string;
    readonly workflow: string;
    readonly state: 'pending' | 'running' | 'waiting' | 'paused' | 'succeeded' | 'failed' | 'cancelled';
    /** How the workflow ended. `none` for a run that goes on, and for one that failed or was cancelled. */
    readonly ending: 'none' | 'end' | 'escalate';
    readonly startedAt: string;
  };
  readonly openedAt: string;
  readonly updatedAt: string;
}
