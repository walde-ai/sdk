import type { RunUsage, RunUsagePage, RunUsageQuery } from '@/sdk/domain/entities/run-usage';
import { UsageBreakdown, UsageBreakdownInput, UsageSummary } from '@/sdk/domain/entities/usage';
import { UsageRepository } from '@/sdk/domain/ports/out/usage-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

/**
 * The wire summary: the SDK entity plus the dated contract's version
 * stamp — the one field the entity omits. The SDK never branches on the
 * stamp, so a later dated contract answers the same entity.
 */
interface UsageSummaryApiData extends Omit<UsageSummary, 'planName'> {
  readonly apiVersion: string;
  /** Added by the `2026-12-19` contract; absent from the earlier ones. */
  readonly planName?: string;
}

/** The wire breakdown: the SDK entity plus the dated contract's version stamp. */
interface UsageBreakdownApiData extends Omit<UsageBreakdown, 'workflows'> {
  readonly apiVersion: string;
  /** Added by the `2026-12-23` contract; absent from the earlier ones. */
  readonly workflows?: UsageBreakdown['workflows'];
}

/**
 * The HTTP usage repository (spec
 * issues/2026-11-14-plan-included-usage): authenticated `GET`s under
 * `/v1/usage`, the tenant resolved server-side from the credential. The
 * repository adds no client-side validation — the range rides the
 * breakdown's query string verbatim, and a server refusal (a `400` whose
 * `metadata.error` names the rule) rejects with that message.
 */
export class HttpUsageRepository implements UsageRepository {
  private static readonly BASE_PATH = '/v1/usage';

  constructor(private readonly apiClient: ApiClient) {}

  async getSummary(): Promise<UsageSummary> {
    const data = await this.apiClient.get<UsageSummaryApiData>(`${HttpUsageRepository.BASE_PATH}/summary`);
    return this.mapSummaryData(data);
  }

  async getBreakdown(input: UsageBreakdownInput): Promise<UsageBreakdown> {
    const params = new URLSearchParams({ fromDt: input.fromDt, toDt: input.toDt });
    const data = await this.apiClient.get<UsageBreakdownApiData>(
      `${HttpUsageRepository.BASE_PATH}/breakdown?${params.toString()}`,
    );
    return this.mapBreakdownData(data);
  }

  async listRuns(query: RunUsageQuery): Promise<RunUsagePage> {
    // Only what the caller named: the platform knows what the rest means.
    const named = Object.entries(query).filter(([, value]) => value !== undefined).map(([name, value]) => [name, String(value)]);
    return withoutVersion(await this.apiClient.get<RunUsagePage & Versioned>(`${HttpUsageRepository.BASE_PATH}/runs?${new URLSearchParams(named).toString()}`));
  }

  async getRun(runId: string): Promise<RunUsage> {
    if (runId === '') {
      // Without an id the address is that of the list.
      throw new Error('usage/invalid-run-id: the id of a run is empty');
    }
    return withoutVersion(await this.apiClient.get<RunUsage & Versioned>(`${HttpUsageRepository.BASE_PATH}/runs/${encodeURIComponent(runId)}`));
  }

  /**
   * Passes the wire payload through, dropping only the version stamp. The
   * `2026-12-19` contract is the `2026-12-14` shape plus `planName`, so an
   * earlier answer reads with `planName` empty.
   */
  private mapSummaryData(data: UsageSummaryApiData): UsageSummary {
    const { apiVersion: _apiVersion, planName, ...summary } = data;
    return { ...summary, planName: typeof planName === 'string' ? planName : '' };
  }

  /**
   * Passes the wire payload through, dropping only the version stamp. An answer
   * from before `2026-12-23` has no `workflows` and reads with none.
   */
  private mapBreakdownData(data: UsageBreakdownApiData): UsageBreakdown {
    const { apiVersion: _apiVersion, workflows, ...breakdown } = data;
    return { ...breakdown, workflows: Array.isArray(workflows) ? workflows : [] };
  }
}

interface Versioned {
  readonly apiVersion: string;
}

function withoutVersion<TAnswer extends object>({ apiVersion: _apiVersion, ...answer }: TAnswer & Versioned): Omit<TAnswer & Versioned, 'apiVersion'> {
  return answer;
}
