/*
 * What the workflow engine and the upgrade function of a workflow say to each
 * other. The engine has a copy of its own, and a parity test compares the two.
 * A change of a member takes a new version.
 */

/** The version of both messages. */
export const WORKFLOW_UPGRADE_API_VERSION = '2026-12-24';

/** Tells the message from every other event that a Lambda receives. */
export const WORKFLOW_UPGRADE_MARKER = 'workflow-upgrade';

/** The most characters of `message`, and of the `rule` of an issue. */
export const MAX_WORKFLOW_UPGRADE_MESSAGE_CHARS = 500;

/** The most entries of `issues`. */
export const MAX_WORKFLOW_UPGRADE_ISSUES = 10;

/** Asks for a state in the form of a newer version class. */
export interface WorkflowUpgradeInvocationV1 {
  readonly waldeInvocation: typeof WORKFLOW_UPGRADE_MARKER;
  readonly apiVersion: typeof WORKFLOW_UPGRADE_API_VERSION;
  readonly workflow: string;
  /** The class of `state`. Null for a run from before the workflow had classes, whose state has the form of the oldest one. */
  readonly fromClass: string | null;
  readonly toClass: string;
  readonly state: Readonly<Record<string, unknown>>;
}

/** One place where a state breaks the schema of a class. */
export interface WorkflowUpgradeIssueV1 {
  readonly path: ReadonlyArray<string | number>;
  /** What the schema says of the place, on one line. Zod names the types and the choices it expects, never the value it got. */
  readonly rule: string;
}

export type WorkflowUpgradeResultV1 =
  | {
      readonly apiVersion: typeof WORKFLOW_UPGRADE_API_VERSION;
      readonly status: 'upgraded';
      readonly state: Readonly<Record<string, unknown>>;
    }
  | {
      readonly apiVersion: typeof WORKFLOW_UPGRADE_API_VERSION;
      readonly status: 'failed';
      /** `state-invalid`: what `upgrade` returned does not fit the class above. `upgrade-failed`: everything else. */
      readonly code: 'upgrade-failed' | 'state-invalid';
      /** The class whose `upgrade` was the problem. */
      readonly versionClass: string;
      /** One line that goes on from `The upgrade from "<versionClass>" failed:`. */
      readonly message: string;
      /** Empty unless the code is `state-invalid`. */
      readonly issues: readonly WorkflowUpgradeIssueV1[];
    };
