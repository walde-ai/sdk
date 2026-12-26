/** What names one call of a connector's tool. */
export interface CaseConnectorCallReference {
  /** The run of the agent, which is not the run of the workflow. */
  readonly runId: string;
  readonly callId: string;
}

/** One call of a connector's tool that the agent of an attempt made. Instants are ISO 8601 in UTC. */
export interface WaldeCaseConnectorCall extends CaseConnectorCallReference {
  /** The name that the agent used, such as `stripe__refundPayment`. */
  readonly tool: string;
  /** `repeated`: an earlier call answers it, and the tool did not run for it. */
  readonly status: 'accepted' | 'running' | 'settled' | 'repeated';
  readonly acceptedAt: string;
  /** Null until the call has settled. */
  readonly settledAt: string | null;
  /** Null until the call has settled. */
  readonly outcome: WaldeCaseConnectorCallOutcome | null;
  /** The call whose outcome answers this one; null for any that is not repeated. */
  readonly answeredBy: CaseConnectorCallReference | null;
}

export interface WaldeCaseConnectorCallOutcome {
  /** `failed` alone means that the tool may have done something. */
  readonly kind: 'succeeded' | 'denied' | 'rejected' | 'misconfigured' | 'not-started' | 'failed';
  /** Such as `limits` or `secret-in-output`; null for a call that succeeded. */
  readonly reason: string | null;
  /** What the agent read instead of a result; null for a call that succeeded. */
  readonly message: string | null;
  /** How long the tool ran; null for a call that did not succeed, of which nobody measured it. */
  readonly durationMs: number | null;
}

/** A text of a call as far as it is shown. */
export interface WaldeCaseConnectorCallText {
  /** JSON, cut after 100,000 characters, so a cut one cannot be parsed. */
  readonly text: string;
  readonly isCut: boolean;
  /** The size of the whole text in UTF-8. */
  readonly bytes: number;
}

/** One call with what went into the tool and what came out. */
export interface WaldeCaseConnectorCallDetails {
  readonly call: WaldeCaseConnectorCall;
  /** Null when they were not stored. */
  readonly arguments: WaldeCaseConnectorCallText | null;
  /** Null when there is none, when it was withheld, and for a repeated call, whose result is that of `answeredBy`. */
  readonly result: WaldeCaseConnectorCallText | null;
}
