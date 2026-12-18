/**
 * Compile-time pins for chart grants and `this.cloud().chart(...)`
 * (spec issues/2026-12-17-walde-ledger/spec-02-chart-of-accounts.md): a
 * method the grants do not cover does not compile, and properties are typed
 * by the chart's current version.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import type { Option, Result } from '@/std';
import type { WaldeError } from '@/sdk/domain/errors';

import { WaldeApi } from '../api';
import { WaldeChartOfAccounts } from '../chart-of-accounts';
import { WaldeStoreVersion } from '../store-version';
import { WaldeStore } from '../store';
import type { WaldeAccount, WaldeAccountCreateResult, WaldeAccountPage } from '../chart/account';
import { applyJsonMergePatch, type WaldeJsonMergePatch } from '../chart/json-merge-patch';

function acceptingSchema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input): { success: true; data: T } => ({ success: true, data: input as T }) };
}

class AccountProperties20261219 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-19';
  static readonly schema = z.object({
    taxCode: z.string().optional(),
    reporting: z.object({ statement: z.enum(['balance-sheet', 'income-statement']), tags: z.array(z.string()) }).optional(),
  });
}

class ItalianGaap extends WaldeChartOfAccounts {
  static readonly properties = WaldeChartOfAccounts.versions(AccountProperties20261219);
}

class UsGaap extends WaldeChartOfAccounts {}

class LeadsStore extends WaldeStore {}

type ItalianProperties = z.infer<typeof AccountProperties20261219.schema>;

const EQUIPMENT = { code: '1500', name: 'Equipment', type: 'asset', normalBalance: 'debit', currency: 'EUR' } as const;

// 1. read and manage: every method compiles with its exact type.
class OpenCompany extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ItalianGaap.grant().read().manage(), UsGaap.grant().read()];

  async handler(): Promise<void> {
    const book = this.cloud().chart(ItalianGaap).book('acme-srl');
    const created: Promise<Result<WaldeAccountCreateResult<ItalianProperties>, WaldeError>> = book
      .create({ ...EQUIPMENT, properties: { taxCode: 'B.II.2' } })
      .resolve();
    const page: Promise<Result<WaldeAccountPage<ItalianProperties>, WaldeError>> = book.list().limit(10).cursor('').resolve();
    const got: Promise<Result<Option<WaldeAccount<ItalianProperties>>, WaldeError>> = book.account('1500').get().resolve();
    const renamed: Promise<Result<WaldeAccount<ItalianProperties>, WaldeError>> = book.account('1500').rename({ name: 'x' }).resolve();
    const patched = book.account('1500').properties().patch({ reporting: { tags: ['fixed'] }, taxCode: null }).resolve();
    const set = book.account('1500').properties().set({ taxCode: 'B' }).resolve();
    const deactivated = book.account('1500').deactivate().resolve();
    const reactivated = book.account('1500').reactivate().resolve();
    void [created, page, got, renamed, patched, set, deactivated, reactivated];

    // @ts-expect-error -- properties follow the current version: taxCode is a string.
    void book.create({ ...EQUIPMENT, properties: { taxCode: 1 } });
    // @ts-expect-error -- an account type outside the enum.
    void book.create({ ...EQUIPMENT, type: 'cash' });

    // UsGaap is granted read only: reads compile, writes do not.
    const usBook = this.cloud().chart(UsGaap).book('acme');
    void usBook.list().resolve();
    void usBook.account('1000').get().resolve();
    // @ts-expect-error -- create needs UsGaap.grant().manage().
    void usBook.create(EQUIPMENT).resolve();
    // @ts-expect-error -- rename needs UsGaap.grant().manage().
    void usBook.account('1000').rename({ name: 'Cash' }).resolve();
    // @ts-expect-error -- deactivate needs UsGaap.grant().manage().
    void usBook.account('1000').deactivate().resolve();
  }
}

// 2. manage alone: reads do not compile.
class Renamer extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [ItalianGaap.grant().manage()];

  async handler(): Promise<void> {
    const book = this.cloud().chart(ItalianGaap).book('acme-srl');
    void book.account('1500').rename({ name: 'x' }).resolve();
    // @ts-expect-error -- list needs ItalianGaap.grant().read().
    void book.list().resolve();
    // @ts-expect-error -- get needs ItalianGaap.grant().read().
    void book.account('1500').get().resolve();
  }
}

// 3. No chart grant: chart(...) does not compile.
class StoreOnly extends WaldeApi<undefined, void> {
  readonly inputSchema = acceptingSchema<undefined>();
  readonly permissions = [LeadsStore.grant().read()];

  async handler(): Promise<void> {
    // @ts-expect-error -- ItalianGaap is not granted.
    void this.cloud().chart(ItalianGaap);
  }
}

// 4. The merge patch type: null deletes, nested objects are partial, arrays replace.
const patch: WaldeJsonMergePatch<ItalianProperties> = { reporting: { tags: [] }, taxCode: null };
const merged: unknown = applyJsonMergePatch({ taxCode: 'B' }, patch);

void [OpenCompany, Renamer, StoreOnly, merged];
