import type { WaldeLedgerSummary } from '@/sdk/domain/entities/ledger/ledger-entry';
import { WaldeError, WaldeLedgerError, WALDE_LEDGER_ERROR_REASONS } from '@/sdk/domain/errors';
import type { WaldeLedgerErrorReason } from '@/sdk/domain/errors';
import type { LedgerAddress, LedgerAdminRepository } from '@/sdk/domain/ports/out/ledger-admin-repository';
import { ApiClient } from '@/sdk/infra/adapters/api-client';

const LEDGER_ERROR_PREFIX = /^ledger\/([a-z-]+):\s*([\s\S]*)$/;

/**
 * The `WaldeLedgerError` a `ledger/<reason>:` failure of the admin API
 * stands for: the reason from the prefix and the message after it. Any
 * other failure is returned unchanged.
 */
export function toLedgerAdminError(error: unknown): unknown {
  if (!(error instanceof Error)) {
    return error;
  }
  const match = LEDGER_ERROR_PREFIX.exec(error.message);
  if (match === null || !(WALDE_LEDGER_ERROR_REASONS as readonly string[]).includes(match[1])) {
    return error;
  }
  return new WaldeLedgerError(match[1] as WaldeLedgerErrorReason, match[2].trim(), {
    ...(error instanceof WaldeError ? error.details ?? {} : {}),
    serverMessage: error.message,
  });
}

/**
 * The ledger admin API over HTTP: `GET /v1/sites/{id}/ledgers` and
 * `POST /v1/sites/{id}/ledgers/{name}/operations`.
 */
export class HttpLedgerAdminRepository implements LedgerAdminRepository {
  constructor(private readonly apiClient: ApiClient) {}

  async list(siteId: string): Promise<WaldeLedgerSummary[]> {
    try {
      const data = await this.apiClient.get<WaldeLedgerSummary[]>(`/v1/sites/${encodeURIComponent(siteId)}/ledgers`);
      return data
        .map((entry): WaldeLedgerSummary => ({ name: entry.name, chart: entry.chart, books: entry.books, terminationProtection: entry.terminationProtection }))
        .sort((left, right) => (left.name < right.name ? -1 : left.name > right.name ? 1 : 0));
    } catch (error) {
      throw toLedgerAdminError(error);
    }
  }

  async operation<T>(address: LedgerAddress, body: Record<string, unknown>): Promise<T> {
    try {
      return await this.apiClient.post<T>(
        `/v1/sites/${encodeURIComponent(address.siteId)}/ledgers/${encodeURIComponent(address.ledgerName)}/operations`,
        body,
      );
    } catch (error) {
      throw toLedgerAdminError(error);
    }
  }
}
