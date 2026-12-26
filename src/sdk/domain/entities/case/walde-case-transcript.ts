/** One entry of what the agent of an attempt read, wrote and called. */
export interface WaldeCaseTranscriptEntry {
  /** Grows from entry to entry, with gaps. */
  readonly seq: number;
  /** ISO 8601 in UTC. */
  readonly ts: string;
  /** The version that the entry was written in. */
  readonly apiVersion: string;
  /** As the harness of the agent wrote it. Its `kind` decides the other members, and a reader leaves out a kind that it does not know. */
  readonly entry: { readonly kind: string; readonly [member: string]: unknown };
}

/** A page of a transcript, at most 4 MiB. */
export interface WaldeCaseTranscriptPage {
  readonly entries: readonly WaldeCaseTranscriptEntry[];
  /** Empty on the last page. */
  readonly nextCursor: string;
}
