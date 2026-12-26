import type { WaldeCaseCapability } from '@/sdk/domain/entities/grant/case-grant';
import type { CompiledWorkflow } from '@/sdk/domain/entities/workflow/compiled-workflow';

/**
 * The workflow engine that `walde dev` runs, and what it needs of the dev
 * server. The engine is a compiled file of this package whose types belong to
 * a private package, so the SDK declares both sides here. A type test holds
 * them against the engine.
 */

/** What happened in a run, for the terminal. */
export type LocalRunFact =
  | { readonly kind: 'started'; readonly source: string; readonly trigger: string | null }
  | { readonly kind: 'step-succeeded'; readonly step: string; readonly attempt: number; readonly durationMs: number }
  | { readonly kind: 'step-failed'; readonly step: string; readonly attempt: number; readonly message: string; readonly retryInMs: number | null }
  | { readonly kind: 'waits-for-time'; readonly step: string; readonly until: string | null }
  | { readonly kind: 'waits-for-callback'; readonly step: string; readonly until: string | null; readonly url: string | null }
  | { readonly kind: 'asks'; readonly step: string; readonly person: string; readonly text: string; readonly choices: readonly { readonly key: string; readonly label: string }[] }
  | { readonly kind: 'agent-asks'; readonly step: string; readonly goal: string; readonly input: object }
  | { readonly kind: 'question-closed'; readonly person: string }
  | { readonly kind: 'repeated'; readonly step: string }
  | { readonly kind: 'paused' | 'resumed' | 'restored' | 'request-changed' | 'cancelled' }
  | { readonly kind: 'moved-to-version'; readonly version: number }
  | { readonly kind: 'kept-version'; readonly version: number; readonly reason: string }
  | { readonly kind: 'ended'; readonly escalation: string | null }
  | { readonly kind: 'failed'; readonly message: string }
  | { readonly kind: 'stands-still'; readonly message: string };

export interface LocalFactOfRun {
  readonly caseReference: number;
  readonly workflow: string;
  readonly fact: LocalRunFact;
}

export interface LocalRefusedStart {
  readonly workflow: string;
  readonly triggerId: string;
  readonly message: string;
}

/** How a call of a handler ended. */
export type LocalStepAnswer =
  /** The result of the step runtime, which may be a failure. */
  | { readonly kind: 'answered'; readonly result: unknown }
  | { readonly kind: 'timed-out'; readonly timeoutSeconds: number }
  | { readonly kind: 'crashed'; readonly message: string };

/** What the engine asks about an agent step, for which the developer answers. */
export interface LocalAgentFacts {
  readonly goal: string;
  readonly timeoutSeconds: number;
  /** The platform settles it with the profile of the agent. No agent talks to anybody locally. */
  readonly conversation: null;
  /** Each issue is one line, and none means that the value fits. */
  readonly issuesOfInput: (input: unknown) => readonly string[];
  readonly issuesOfOutput: (output: unknown) => readonly string[];
}

export interface LocalTaskFacts {
  /** After how long the engine gives up on a result. */
  readonly resultWithinSeconds: number;
  /** Null for every task but an agent step. */
  readonly agent: LocalAgentFacts | null;
}

export interface LocalLogEntry {
  readonly level: 'debug' | 'info' | 'warn' | 'error';
  readonly message: string;
  readonly fields: Readonly<Record<string, unknown>>;
}

/** The project and the process, as the engine sees them. */
export interface ILocalEngineHost {
  /** The project's directory, which messages leave out of a path. */
  readonly root: string;
  /** `dev/cloud/.walde` of the project. */
  readonly stateFolder: string;
  /** Where the dev server answers, without a slash at the end. */
  readonly origin: string;
  readonly processId: number;
  readonly port: number;
  readonly site: { readonly tenantId: string; readonly siteId: string; readonly name: string };
  readonly user: { readonly userId: string; readonly name: string };
  readonly workflows: readonly {
    readonly compiled: CompiledWorkflow;
    /** The text of the file with the version classes, or null when there is none. */
    readonly versionsText: string | null;
  }[];
  readonly categoryPaths: readonly string[] | null;
  /** The JSON Schema of the message that a WhatsApp command gives to a workflow. */
  readonly whatsAppMessageSchema: LocalJsonObject;
  /** The JSON Schema of what the platform adds to a request in a conversation. */
  readonly conversationRequestSchema: LocalJsonObject;
  readonly now: () => number;
  /** Null when the project has no such task. */
  readonly taskOf: (name: string) => LocalTaskFacts | null;
  readonly hasPool: (pool: string) => boolean;
  readonly hasPoolUser: (user: { readonly pool: string; readonly userId: string }) => Promise<boolean>;
  /** Calls the handler of a step. The signal fires when the attempt is cancelled or the server stops. */
  readonly runStep: (invocation: object, signal: AbortSignal) => Promise<LocalStepAnswer>;
  /** Calls the upgrade function of a workflow. */
  readonly upgrade: (invocation: object) => Promise<unknown>;
  readonly tell: (fact: LocalFactOfRun) => void;
  readonly tellRefusedStart: (refused: LocalRefusedStart) => void;
  readonly log: (entry: LocalLogEntry) => void;
}

export type LocalJsonValue = string | number | boolean | null | LocalJsonObject | readonly LocalJsonValue[];
export interface LocalJsonObject {
  readonly [name: string]: LocalJsonValue;
}

/** The answer to a request, which the dev server puts into HTTP. */
export type LocalAnswer =
  | { readonly kind: 'done'; readonly status: 200 | 202; readonly payload: object }
  | {
      readonly kind: 'refused';
      readonly status: number;
      readonly message: string;
      readonly issues: readonly { readonly path: string; readonly message: string }[];
    };

/** A request about a case. The address is an id or a number, or null for a request about no single case. */
export interface LocalCaseRequest {
  readonly caseAddress: string | null;
  readonly body: unknown;
}

/** The same from the code of the project, which may do what its grants say. */
export interface LocalTaskCaseRequest extends LocalCaseRequest {
  readonly caller: {
    readonly task: string;
    readonly capabilities: readonly WaldeCaseCapability[];
    /** The id of the case that the code runs for as a step, or null. */
    readonly ownCase: string | null;
  };
}

export interface LocalWaitRequest extends LocalCaseRequest {
  readonly caseAddress: string;
}

export interface LocalEventStart {
  readonly workflow: string;
  readonly caseReference: number;
  readonly outcome: 'started' | 'repeated';
}

export interface LocalSummary {
  readonly workflows: readonly { readonly name: string; readonly version: number }[];
  readonly caseCount: number;
  readonly runCount: number;
}

/** The workflows and cases of one project, for as long as its dev server runs. */
export interface ILocalEngine {
  readonly operate: (request: LocalCaseRequest) => Promise<LocalAnswer>;
  readonly operateForTask: (request: LocalTaskCaseRequest) => Promise<LocalAnswer>;
  readonly stepFiles: (request: { readonly token: string; readonly body: unknown }) => Promise<LocalAnswer>;
  readonly completeCallback: (request: { readonly token: string; readonly mediaType: string | null; readonly body: string }) => Promise<LocalAnswer>;
  readonly skip: (request: LocalWaitRequest) => Promise<LocalAnswer>;
  readonly answer: (request: LocalWaitRequest) => Promise<LocalAnswer>;
  readonly startFromTrigger: (request: { readonly workflow: string; readonly triggerId: string; readonly body: unknown }) => Promise<LocalAnswer>;
  readonly deliverEvent: (event: {
    readonly name: string;
    readonly id: string | null;
    readonly data: LocalJsonValue;
    readonly envelope: LocalJsonObject;
  }) => Promise<readonly LocalEventStart[]>;
  /** The bytes behind the address of a file or a payload, or null for an address that is not valid any more. */
  readonly download: (ticket: string) => { readonly contents: Uint8Array; readonly contentType: string; readonly contentDisposition: string | null } | null;
  readonly upload: (ticket: string, form: { readonly key: string; readonly contents: Uint8Array }) => 'stored' | 'no-ticket' | 'wrong-size';
  readonly summary: () => LocalSummary;
  /** Goes on with the runs of the files. It is called once, when the server listens. */
  readonly recover: () => Promise<void>;
  /** Fires the signals of the running handlers and marks the stop for the next start. */
  readonly stop: () => void;
}

/** Reads the files of the project. It throws an error whose message is for the developer when it cannot. */
export type CreateLocalEngine = (host: ILocalEngineHost) => ILocalEngine;
