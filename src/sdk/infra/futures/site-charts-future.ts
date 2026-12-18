import { Future, Result, err, ok } from '@/std';
import type { Option } from '@/std';

import {
  ACCOUNT_IDENTIFIER_PATTERN,
  ACCOUNT_PAGE_DEFAULT,
  ACCOUNT_PAGE_MAX,
  type WaldeAccount,
  type WaldeAccountCreateResult,
  type WaldeAccountInput,
  type WaldeAccountPage,
  type WaldeChartSummary,
} from '@/sdk/domain/entities/chart/account';
import { RESOURCE_NAME_PATTERN } from '@/sdk/domain/entities/resource-names';
import { WaldeConfigurationError, WaldeUsageError, WaldeValidationError, toWaldeError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type {
  ChartAccountMutation,
  ChartAdminRepository,
  ChartBookAddress,
} from '@/sdk/domain/ports/out/chart-admin-repository';

/**
 * A terminal admin chart future: runs one call of the chart admin API and
 * answers a `WaldeChartError` for a `chart/<reason>:` refusal, or the admin
 * client's error otherwise. Never mediated: accounts change outside the hub.
 */
export class SiteChartOperationFuture<T> extends Future<T, never> {
  constructor(private readonly run: () => Promise<T>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<T, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

function requireIdentifier(kind: 'book' | 'code', value: unknown): string {
  if (typeof value !== 'string' || !ACCOUNT_IDENTIFIER_PATTERN.test(value)) {
    throw new WaldeValidationError(
      `Invalid account ${kind} ${JSON.stringify(value) ?? String(value)}: a ${kind} is 1 to 64 characters of letters, digits, ".", "_", ":" or "-".`,
      { [kind]: value },
    );
  }
  return value;
}

/** `book({ id }).list()`: one page of accounts in code order, `limit` 1 to 100 (50 by default). */
export class SiteAccountListFuture extends Future<WaldeAccountPage, never> {
  constructor(
    private readonly repo: ChartAdminRepository,
    private readonly address: ChartBookAddress,
    private readonly page: { limit: number; cursor: string } = { limit: ACCOUNT_PAGE_DEFAULT, cursor: '' },
  ) {
    super({ parent: undefined as never });
  }

  limit(n: number): SiteAccountListFuture {
    if (typeof n !== 'number' || !Number.isInteger(n) || n < 1 || n > ACCOUNT_PAGE_MAX) {
      throw new WaldeValidationError(`Chart "${this.address.chartName}" lists 1 to ${ACCOUNT_PAGE_MAX} accounts per page.`, { limit: n });
    }
    return new SiteAccountListFuture(this.repo, this.address, { ...this.page, limit: n });
  }

  cursor(c: string): SiteAccountListFuture {
    if (typeof c !== 'string') {
      throw new WaldeValidationError(`Chart "${this.address.chartName}" takes a string cursor.`, {});
    }
    return new SiteAccountListFuture(this.repo, this.address, { ...this.page, cursor: c });
  }

  async resolve(): Promise<Result<WaldeAccountPage, WaldeError>> {
    return await new SiteChartOperationFuture(() => this.repo.listAccounts(this.address, this.page)).resolve();
  }
}

/** `account(code).properties()`: `set` replaces them, `patch` merges an RFC 7396 patch. */
export class SiteAccountPropertiesFuture {
  constructor(
    private readonly repo: ChartAdminRepository,
    private readonly address: ChartBookAddress,
    private readonly code: string,
  ) {}

  set(properties: Record<string, unknown>): SiteChartOperationFuture<WaldeAccount> {
    return this.mutate({ op: 'accounts-properties-set', code: this.code, properties });
  }

  patch(patch: Record<string, unknown>): SiteChartOperationFuture<WaldeAccount> {
    return this.mutate({ op: 'accounts-properties-patch', code: this.code, patch });
  }

  private mutate(mutation: ChartAccountMutation): SiteChartOperationFuture<WaldeAccount> {
    return new SiteChartOperationFuture(() => this.repo.mutateAccount(this.address, mutation));
  }
}

/** `book({ id }).account(code)`: one account's operations. */
export class SiteAccountFuture extends Future<never, never> {
  constructor(
    private readonly repo: ChartAdminRepository,
    private readonly address: ChartBookAddress,
    private readonly code: string,
  ) {
    super({ parent: undefined as never });
  }

  get(): SiteChartOperationFuture<Option<WaldeAccount>> {
    return new SiteChartOperationFuture(() => this.repo.getAccount(this.address, this.code));
  }

  rename(input: { name: string }): SiteChartOperationFuture<WaldeAccount> {
    return this.mutate({ op: 'accounts-rename', code: this.code, name: input?.name });
  }

  properties(): SiteAccountPropertiesFuture {
    return new SiteAccountPropertiesFuture(this.repo, this.address, this.code);
  }

  deactivate(): SiteChartOperationFuture<WaldeAccount> {
    return this.mutate({ op: 'accounts-deactivate', code: this.code });
  }

  reactivate(): SiteChartOperationFuture<WaldeAccount> {
    return this.mutate({ op: 'accounts-reactivate', code: this.code });
  }

  private mutate(mutation: ChartAccountMutation): SiteChartOperationFuture<WaldeAccount> {
    return new SiteChartOperationFuture(() => this.repo.mutateAccount(this.address, mutation));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteAccountFuture is a navigation future and cannot be resolved directly. Call .get(), .rename({ name }), .properties().set(...), .properties().patch(...), .deactivate() or .reactivate().');
  }
}

/** `chart({ name }).book({ id })`: the accounts of one book. */
export class SiteChartBookFuture extends Future<never, never> {
  constructor(
    private readonly repo: ChartAdminRepository,
    private readonly address: ChartBookAddress,
  ) {
    super({ parent: undefined as never });
  }

  list(): SiteAccountListFuture {
    return new SiteAccountListFuture(this.repo, this.address);
  }

  create(account: WaldeAccountInput): SiteChartOperationFuture<WaldeAccountCreateResult> {
    return new SiteChartOperationFuture(() => this.repo.createAccount(this.address, account));
  }

  account(code: string): SiteAccountFuture {
    return new SiteAccountFuture(this.repo, this.address, requireIdentifier('code', code));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteChartBookFuture is a navigation future and cannot be resolved directly. Call .list(), .create(account) or .account(code).');
  }
}

/** `site({ id }).chart({ name })`: reach a book. */
export class SiteChartFuture extends Future<never, never> {
  constructor(
    private readonly repo: ChartAdminRepository,
    private readonly siteId: string,
    private readonly chartName: string,
  ) {
    super({ parent: undefined as never });
  }

  book(params: { id: string }): SiteChartBookFuture {
    return new SiteChartBookFuture(this.repo, {
      siteId: this.siteId,
      chartName: this.chartName,
      book: requireIdentifier('book', params?.id),
    });
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteChartFuture is a navigation future and cannot be resolved directly. Call .book({ id }).');
  }
}

/** `site({ id }).charts()`: the site's charts of accounts. */
export class SiteChartsFuture extends Future<never, never> {
  constructor(
    private readonly repo: ChartAdminRepository,
    private readonly siteId: string,
  ) {
    super({ parent: undefined as never });
  }

  /** The site's charts, sorted by name: `[{ name, terminationProtection }]`. */
  list(): SiteChartOperationFuture<WaldeChartSummary[]> {
    return new SiteChartOperationFuture(() => this.repo.list(this.siteId));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('SiteChartsFuture is a navigation future and cannot be resolved directly. Call .list().');
  }
}

/** Build `site({ id }).chart({ name })`, checking the name eagerly. */
export function siteChartFuture(repo: ChartAdminRepository, siteId: string, params: { name: string }): SiteChartFuture {
  if (typeof params?.name !== 'string' || !RESOURCE_NAME_PATTERN.test(params.name)) {
    throw new WaldeConfigurationError(
      `Invalid chart name "${String(params?.name)}": a chart name must be one to sixty lowercase letters, digits or dashes and never start or end with a dash.`,
      { chartName: params?.name },
    );
  }
  return new SiteChartFuture(repo, siteId, params.name);
}
