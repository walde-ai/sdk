export interface CallTimeParams {
  readonly totalMs: number;
  readonly now: () => Date;
}

/** The time that several pieces of work may take together. What happens between them does not count. */
export class CallTime {
  private spentMs = 0;

  constructor(private readonly params: CallTimeParams) {}

  /** The signal fires when no time is left. */
  async spend<T>(work: (signal: AbortSignal) => Promise<T>): Promise<T> {
    const { totalMs, now } = this.params;
    const startedAt = now().getTime();
    try {
      return await work(AbortSignal.timeout(Math.max(0, totalMs - this.spentMs)));
    } finally {
      this.spentMs += Math.max(0, now().getTime() - startedAt);
    }
  }
}
