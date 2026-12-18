import type { Option } from '@/std';
import type {
  WaldeAccount,
  WaldeAccountCreateResult,
  WaldeAccountPage,
  WaldeChartSummary,
} from '@/sdk/domain/entities/chart/account';

/** The site, chart and book every account operation of the admin API names. */
export interface ChartBookAddress {
  readonly siteId: string;
  readonly chartName: string;
  readonly book: string;
}

/** One account operation of the admin API: its `op` and the fields it carries beside `book`. */
export type ChartAccountMutation =
  | { readonly op: 'accounts-rename'; readonly code: string; readonly name: string }
  | { readonly op: 'accounts-properties-set'; readonly code: string; readonly properties: unknown }
  | { readonly op: 'accounts-properties-patch'; readonly code: string; readonly patch: unknown }
  | { readonly op: 'accounts-deactivate'; readonly code: string }
  | { readonly op: 'accounts-reactivate'; readonly code: string };

/**
 * The admin API of charts: the site's charts, and the account operations of
 * one chart's book. Implementations throw `WaldeChartError` for a refusal
 * the API answers with a `chart/<reason>:` prefix, and the admin client's
 * error for any other failure.
 */
export interface ChartAdminRepository {
  list(siteId: string): Promise<WaldeChartSummary[]>;
  listAccounts(address: ChartBookAddress, page: { limit: number; cursor: string }): Promise<WaldeAccountPage>;
  getAccount(address: ChartBookAddress, code: string): Promise<Option<WaldeAccount>>;
  createAccount(address: ChartBookAddress, account: unknown): Promise<WaldeAccountCreateResult>;
  mutateAccount(address: ChartBookAddress, mutation: ChartAccountMutation): Promise<WaldeAccount>;
}
