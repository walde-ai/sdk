import { Option, none, some } from '@/std';

import type {
  WaldeAccount,
  WaldeAccountCreateResult,
  WaldeAccountPage,
  WaldeChartSummary,
} from '@/sdk/domain/entities/chart/account';
import { WaldeChartError, WaldeError, WALDE_CHART_ERROR_REASONS } from '@/sdk/domain/errors';
import type { WaldeChartErrorReason } from '@/sdk/domain/errors';
import type {
  ChartAccountMutation,
  ChartAdminRepository,
  ChartBookAddress,
} from '@/sdk/domain/ports/out/chart-admin-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

const CHART_ERROR_PREFIX = /^chart\/([a-z-]+):\s*([\s\S]*)$/;
const CONFLICT_FIELDS = /different values of: ([A-Za-z, ]+?)\.?$/;

/**
 * The `WaldeChartError` a `chart/<reason>:` failure of the admin API stands
 * for: the reason from the prefix, the message after it, and for
 * `account-conflict` the differing fields the message ends with. Any other
 * failure is returned unchanged.
 */
export function toChartAdminError(error: unknown): unknown {
  if (!(error instanceof Error)) {
    return error;
  }
  const match = CHART_ERROR_PREFIX.exec(error.message);
  if (match === null || !(WALDE_CHART_ERROR_REASONS as readonly string[]).includes(match[1])) {
    return error;
  }
  const reason = match[1] as WaldeChartErrorReason;
  const message = match[2].trim();
  const details: Record<string, unknown> = {
    ...(error instanceof WaldeError ? error.details ?? {} : {}),
    serverMessage: error.message,
  };
  if (reason === 'account-conflict') {
    const fields = CONFLICT_FIELDS.exec(message);
    details.fields = fields === null ? [] : fields[1].split(',').map((field) => field.trim()).filter((field) => field.length > 0);
  }
  return new WaldeChartError(reason, message, details);
}

interface ChartSummaryApiData {
  readonly name: string;
  readonly terminationProtection: boolean;
  readonly ledgers?: readonly string[];
}

function byName(left: WaldeChartSummary, right: WaldeChartSummary): number {
  return left.name < right.name ? -1 : left.name > right.name ? 1 : 0;
}

/**
 * The chart admin API over HTTP: `GET /v1/sites/{id}/charts` and
 * `POST /v1/sites/{id}/charts/{name}/operations`, whose body names the
 * operation (`op`) beside its fields.
 */
export class HttpChartAdminRepository implements ChartAdminRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async list(siteId: string): Promise<WaldeChartSummary[]> {
    try {
      const data = await this.apiClient.get<ChartSummaryApiData[]>(`/v1/sites/${encodeURIComponent(siteId)}/charts`);
      return data
        .map((entry): WaldeChartSummary => ({ name: entry.name, terminationProtection: entry.terminationProtection, ledgers: [...(entry.ledgers ?? [])].sort() }))
        .sort(byName);
    } catch (error) {
      throw toChartAdminError(error);
    }
  }

  async listAccounts(address: ChartBookAddress, page: { limit: number; cursor: string }): Promise<WaldeAccountPage> {
    const data = await this.operation<{ items: WaldeAccount[]; nextCursor: string }>(address, {
      op: 'accounts-list',
      limit: page.limit,
      cursor: page.cursor,
    });
    return { items: data.items, nextCursor: data.nextCursor ?? '' };
  }

  async getAccount(address: ChartBookAddress, code: string): Promise<Option<WaldeAccount>> {
    const data = await this.operation<{ account: WaldeAccount | null }>(address, { op: 'accounts-get', code });
    return data.account === null || data.account === undefined ? none() : some(data.account);
  }

  async createAccount(address: ChartBookAddress, account: unknown): Promise<WaldeAccountCreateResult> {
    return await this.operation<WaldeAccountCreateResult>(address, { op: 'accounts-create', account });
  }

  async mutateAccount(address: ChartBookAddress, mutation: ChartAccountMutation): Promise<WaldeAccount> {
    const data = await this.operation<{ account: WaldeAccount }>(address, { ...mutation });
    return data.account;
  }

  private async operation<T>(address: ChartBookAddress, body: Record<string, unknown>): Promise<T> {
    try {
      return await this.apiClient.post<T>(
        `/v1/sites/${encodeURIComponent(address.siteId)}/charts/${encodeURIComponent(address.chartName)}/operations`,
        { ...body, book: address.book },
      );
    } catch (error) {
      throw toChartAdminError(error);
    }
  }
}
