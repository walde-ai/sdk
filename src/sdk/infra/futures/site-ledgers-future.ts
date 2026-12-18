import { Future, Result, err, none, ok, some } from '@/std';
import type { Option } from '@/std';
import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import { WaldeConfigurationError, WaldeUsageError, toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  WaldeLedgerBookPage,
  WaldeLedgerEntry,
  WaldeLedgerEntryPage,
  WaldeLedgerLinePage,
  WaldeLedgerPostResult,
  WaldeLedgerSummary,
} from '@/sdk/domain/entities/ledger/ledger-entry';
import type { WaldeLedgerBalance, WaldeTrialBalance } from '@/sdk/domain/entities/ledger/signed-balance';
import {
  auditFromWire,
  balanceFromWire,
  bookFromWire,
  entryFromWire,
  entryInputToWire,
  lineRecordFromWire,
  trialBalanceFromWire,
  type WaldeLedgerAudit,
} from '@/sdk/domain/entities/ledger/ledger-wire';
import type { LedgerAddress, LedgerAdminRepository } from '@/sdk/domain/ports/out/ledger-admin-repository';
import { LedgerBookFuture, LedgerOperationFuture, LedgerPageFuture, type LedgerBackend, type LedgerRange } from './ledger-future';

type Wire = Record<string, unknown>;

async function call<T>(run: () => Promise<T>): Promise<Result<T, WaldeError>> {
  try {
    return ok(await run());
  } catch (error) {
    return err(toWaldeError(error));
  }
}

function pageOf<T>(data: Wire, map: (item: Wire) => T): { items: T[]; nextCursor: string } {
  return { items: (Array.isArray(data.items) ? data.items : []).map((item) => map(item as Wire)), nextCursor: typeof data.nextCursor === 'string' ? data.nextCursor : '' };
}

function rangeOf(range: LedgerRange): Wire {
  const body: Wire = {};
  for (const key of ['from', 'to', 'limit', 'cursor'] as const) {
    if (range[key] !== undefined) {
      body[key] = range[key];
    }
  }
  return body;
}

/** The admin clients' ledger backend: each call is one operation of the ledger admin API. */
export class LedgerAdminBackend implements LedgerBackend {
  constructor(private readonly repo: LedgerAdminRepository, private readonly address: LedgerAddress) {}

  get ledgerName(): string {
    return this.address.ledgerName;
  }

  private op(body: Wire): Promise<Wire> {
    return this.repo.operation<Wire>(this.address, body);
  }

  post(book: string, entry: unknown): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    return call(async () => {
      const data = await this.op({ op: 'entries-post', book, entry: entryInputToWire(entry) });
      return { outcome: data.outcome === 'duplicate' ? 'duplicate' : 'posted', entry: entryFromWire(data.entry as Wire) };
    });
  }

  reverse(book: string, id: string, input: unknown): Promise<Result<WaldeLedgerPostResult, WaldeError>> {
    return call(async () => {
      const fields = (typeof input === 'object' && input !== null ? input : {}) as Wire;
      const data = await this.op({ op: 'entries-reverse', book, id, date: fields.date, ...(fields.description === undefined ? {} : { description: fields.description }) });
      return { outcome: data.outcome === 'duplicate' ? 'duplicate' : 'posted', entry: entryFromWire(data.entry as Wire) };
    });
  }

  get(book: string, id: string): Promise<Result<Option<WaldeLedgerEntry>, WaldeError>> {
    return call(async () => {
      const data = await this.op({ op: 'entries-get', book, id });
      return data.entry === null || data.entry === undefined ? none() : some(entryFromWire(data.entry as Wire));
    });
  }

  listEntries(book: string, range: LedgerRange): Promise<Result<WaldeLedgerEntryPage, WaldeError>> {
    return call(async () => pageOf(await this.op({ op: 'entries-list', book, ...rangeOf(range) }), entryFromWire));
  }

  listBooks(page: { limit?: number; cursor?: string }): Promise<Result<WaldeLedgerBookPage, WaldeError>> {
    return call(async () => pageOf(await this.op({ op: 'books-list', ...rangeOf(page) }), bookFromWire));
  }

  balance(book: string, account: string): Promise<Result<WaldeLedgerBalance, WaldeError>> {
    return call(async () => balanceFromWire((await this.op({ op: 'balance', book, account })).balance as Wire));
  }

  balances(book: string, accounts: unknown): Promise<Result<WaldeLedgerBalance[], WaldeError>> {
    return call(async () => pageOf(await this.op({ op: 'balances', book, accounts }), balanceFromWire).items);
  }

  trialBalance(book: string): Promise<Result<WaldeTrialBalance, WaldeError>> {
    return call(async () => trialBalanceFromWire(await this.op({ op: 'trial-balance', book })));
  }

  lines(book: string, account: string, range: LedgerRange): Promise<Result<WaldeLedgerLinePage, WaldeError>> {
    return call(async () => pageOf(await this.op({ op: 'lines', book, account, ...rangeOf(range) }), lineRecordFromWire));
  }

  audit(book: string, cursor: string): Promise<Result<WaldeLedgerAudit, WaldeError>> {
    return call(async () => auditFromWire(await this.op({ op: 'audit', book, ...(cursor === '' ? {} : { cursor }) })));
  }
}

/** `book({ id }).audit()`: one page of the book's audit, resumed by `cursor`. */
export class SiteLedgerAuditFuture extends LedgerOperationFuture<WaldeLedgerAudit> {
  constructor(private readonly backend: LedgerAdminBackend, private readonly book: string, private readonly auditCursor = '') {
    super(() => backend.audit(book, auditCursor));
  }

  cursor(cursor: string): SiteLedgerAuditFuture {
    return new SiteLedgerAuditFuture(this.backend, this.book, cursor);
  }
}

/** `ledger({ name }).book({ id })`: a book's entries, balances, trial balance and lines, and its audit. */
export class SiteLedgerBookFuture extends LedgerBookFuture {
  constructor(private readonly adminBackend: LedgerAdminBackend, book: string) {
    super(adminBackend, book);
  }

  /** Fold each account's lines and compare them with its balance item: at most 50 accounts or 20 s per call. */
  audit(): SiteLedgerAuditFuture {
    return new SiteLedgerAuditFuture(this.adminBackend, this.book);
  }
}

/** `ledger({ name }).books()`: the ledger's books. */
export class SiteLedgerBooksFuture {
  constructor(private readonly backend: LedgerAdminBackend) {}

  list(): LedgerPageFuture<WaldeLedgerBookPage> {
    return new LedgerPageFuture((page) => this.backend.listBooks(page));
  }
}

/** `site({ id }).ledger({ name })`: reach a book, or list the books. Never mediated. */
export class SiteLedgerFuture extends Future<never, never> {
  private readonly backend: LedgerAdminBackend;

  constructor(repo: LedgerAdminRepository, address: LedgerAddress) {
    super({ parent: undefined as never });
    this.backend = new LedgerAdminBackend(repo, address);
  }

  book(params: { id: string }): SiteLedgerBookFuture {
    return new SiteLedgerBookFuture(this.backend, params?.id);
  }

  books(): SiteLedgerBooksFuture {
    return new SiteLedgerBooksFuture(this.backend);
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteLedgerFuture is a navigation future and cannot be resolved directly. Call .book({ id }) or .books().list().');
  }
}

/** `site({ id }).ledgers()`: the site's ledgers. */
export class SiteLedgersFuture extends Future<never, never> {
  constructor(private readonly repo: LedgerAdminRepository, private readonly siteId: string) {
    super({ parent: undefined as never });
  }

  /** The site's ledgers, sorted by name: `[{ name, chart, books, terminationProtection }]`. */
  list(): LedgerOperationFuture<WaldeLedgerSummary[]> {
    return new LedgerOperationFuture(() => call(() => this.repo.list(this.siteId)));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteLedgersFuture is a navigation future and cannot be resolved directly. Call .list().');
  }
}

/** Build `site({ id }).ledger({ name })`, checking the name eagerly. */
export function siteLedgerFuture(repo: LedgerAdminRepository, siteId: string, params: { name: string }): SiteLedgerFuture {
  if (typeof params?.name !== 'string' || !RESOURCE_NAME_PATTERN.test(params.name)) {
    throw new WaldeConfigurationError(
      `Invalid ledger name "${String(params?.name)}": a ledger name must be one to sixty lowercase letters, digits or dashes and never start or end with a dash.`,
      { ledgerName: params?.name },
    );
  }
  return new SiteLedgerFuture(repo, { siteId, ledgerName: params.name });
}
