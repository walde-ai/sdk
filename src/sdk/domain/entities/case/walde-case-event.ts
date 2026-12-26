import type { CaseUser } from './walde-case';

/** Who wrote an event of a case. */
export type CaseAuthor =
  | { readonly kind: 'engine' }
  | {
      readonly kind: 'agent';
      /** The agent's name. */
      readonly agent: string;
      readonly runId: string;
      readonly execution: string;
      readonly step: string;
      readonly entry: number;
      readonly iteration: number;
      readonly attempt: number;
    }
  | { readonly kind: 'step'; readonly execution: string; readonly step: string; readonly attempt: number }
  | { readonly kind: 'user'; readonly user: CaseUser; readonly name: string }
  | { readonly kind: 'cloud-api'; readonly task: string; readonly onBehalfOf: CaseUser | null };

/** `worklog` holds the comments and their retraction, `activity` everything else. */
export type CaseChannel = 'activity' | 'worklog';

/** An event in the log of a case. */
export interface WaldeCaseEvent {
  readonly id: string;
  /** The platform can add a type, so skip one that you do not know. */
  readonly type: string;
  readonly channel: CaseChannel;
  readonly at: string;
  readonly author: CaseAuthor;
  /** Its members depend on the type. The `text` of a retracted comment is null. */
  readonly payload: Readonly<Record<string, unknown>>;
  /** The place in the run that the event comes from, or null for a post of a person, an agent or a Cloud API. */
  readonly source: {
    readonly executionId: string;
    /** This and the next two are null for an event of the whole run. */
    readonly step: string | null;
    readonly iteration: number | null;
    readonly attempt: number | null;
  } | null;
  /** Whether it is a comment that was taken back. */
  readonly retracted: boolean;
}
