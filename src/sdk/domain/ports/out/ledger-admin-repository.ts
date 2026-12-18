import type { WaldeLedgerSummary } from '@/sdk/domain/entities/ledger/ledger-entry';

/** The site and ledger every operation of the ledger admin API names. */
export interface LedgerAddress {
  readonly siteId: string;
  readonly ledgerName: string;
}

/**
 * The admin API of ledgers: the site's ledgers, and one operation of a
 * ledger, whose body names the operation (`op`) beside its fields and
 * answers the operation's JSON. Implementations throw `WaldeLedgerError`
 * for a refusal the API answers with a `ledger/<reason>:` prefix, and the
 * admin client's error for any other failure.
 */
export interface LedgerAdminRepository {
  list(siteId: string): Promise<WaldeLedgerSummary[]>;
  operation<T>(address: LedgerAddress, body: Record<string, unknown>): Promise<T>;
}
