import type { RunUsage, RunUsagePage, RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import {
  UsageBreakdown,
  UsageBreakdownInput,
  UsageSummary,
} from '@/sdk/domain/entities/usage';

/**
 * Port for the tenant usage reads (spec
 * issues/2026-11-14-plan-included-usage): the wallet state of the
 * current billing period and the statement of a day range, both resolved
 * server-side from the caller's credential — the caller never names the
 * tenant. A refused read rejects with the server's error message.
 */
export interface UsageRepository {
  getSummary(): Promise<UsageSummary>;

  getBreakdown(input: UsageBreakdownInput): Promise<UsageBreakdown>;

  /** One page of what each run used on each day of a range. */
  listRuns(query: RunUsageQuery): Promise<RunUsagePage>;

  /** What one run used from its start to its end, or until now. */
  getRun(runId: string): Promise<RunUsage>;
}
