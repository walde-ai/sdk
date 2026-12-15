/**
 * Clock and timer abstraction used by `UserPoolSession` for expiry arithmetic
 * and background refresh scheduling.
 */
export interface IClock {
  nowMs(): number;
  schedule(callback: () => void, delayMs: number): () => void;
}
