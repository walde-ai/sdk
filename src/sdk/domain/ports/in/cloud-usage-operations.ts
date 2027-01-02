import type { Result } from '@/std';
import type { RunUsage, RunUsagePage, RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import type { WaldeError } from '@/sdk/domain/errors';

/** A read of usage: resolve it to make it. */
export interface WaldeRunUsageResolvable<TUsage> {
  resolve(): Promise<Result<TUsage, WaldeError>>;
}

/** What the agents of the account used, `this.cloud().usage()`. */
export interface WaldeCloudUsageOperations {
  /**
   * What each run used on each UTC day of a range, page by page. The runs of
   * an agent for a day add up to its line in `admin.usage().breakdown()`. All
   * tasks of a site together can make 60 calls a minute.
   */
  runs(query: RunUsageQuery): WaldeRunUsageResolvable<RunUsagePage>;
  /** What one run used from its start to its end, or until now. */
  run(runId: string): WaldeRunUsageResolvable<RunUsage>;
}
