import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { Result, ok } from '@/std';
import { WaldeChartAccessError, WaldeChartError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import { WaldeChartOfAccounts } from '@/sdk/domain/entities/chart-of-accounts';
import { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { WaldeStoreVersion } from '@/sdk/domain/entities/store-version';
import { ChartDefinitionReader } from '@/sdk/domain/entities/chart-definition-reader';
import type { StoreKey } from '@/sdk/domain/entities/store-definition';
import type { IStoreEngine, IStoreEngineFactory, StoreEngineUpdate } from '@/sdk/domain/ports/out/store-engine';
import { LocalFileStoreEngineFactory } from '@/sdk/infra/dev/local-file-store-engine-factory';
import { WaldeHandlerCloud } from '@/sdk/infra/futures/walde-handler-cloud';
import type { IUserPoolAdminEngineFactory } from '@/sdk/domain/ports/out/user-pool-admin-engine';
import { PatchAccountProperties } from '../patch-account-properties';
import { CreateAccount } from '../create-account';

/**
 * The chart data plane end to end on the local engine of `walde dev`, over
 * a real temporary directory, and the revision retry of `patch` over an
 * engine that loses the race on purpose.
 */

let root: string;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-chart-'));
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

class AccountProperties20261218 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-18';
  static readonly schema = z.object({ taxCode: z.string().optional() });
  static upgrade(document: { taxCode?: string }): { taxCode?: string; reporting: { statement: 'balance-sheet'; tags: string[] } } {
    return { ...document, reporting: { statement: 'balance-sheet', tags: ['upgraded'] } };
  }
}

class AccountProperties20261219 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-19';
  static readonly schema = z.object({
    taxCode: z.string().optional(),
    reporting: z.object({
      statement: z.enum(['balance-sheet', 'income-statement']),
      line: z.string().optional(),
      tags: z.array(z.string()),
    }).optional(),
    bank: z.object({ iban: z.string(), bic: z.string() }).nullable().optional(),
  });
}

class ItalianGaap extends WaldeChartOfAccounts {
  static readonly properties = WaldeChartOfAccounts.versions(AccountProperties20261219, AccountProperties20261218);
}


class UsGaap extends WaldeChartOfAccounts {}

const noUserPools = (): IUserPoolAdminEngineFactory => {
  throw new Error('no user pools in this test');
};

function cloudOf(permissions: unknown[], factory: IStoreEngineFactory = new LocalFileStoreEngineFactory({ root, definitions: [] })): WaldeHandlerCloud {
  return new WaldeHandlerCloud({ grants: WaldeGrantSet.fromPermissions(permissions, 'Books'), storeEngineFactory: () => factory, userPoolAdminEngineFactory: noUserPools, filesEngineFactory: (): never => null as never, filesTargetSigner: (): never => null as never, logger: (): never => null as never });
}

function unwrap<T>(result: Result<T, WaldeError>): T {
  if (result.isErr()) {
    throw result.unwrapErr();
  }
  return result.unwrap();
}

function errorOf<T>(result: Result<T, WaldeError>): WaldeError {
  expect(result.isErr()).toBe(true);
  return result.unwrapErr();
}

const EQUIPMENT = {
  code: '1500',
  name: 'Equipment',
  type: 'asset',
  normalBalance: 'debit',
  currency: 'EUR',
  properties: { taxCode: 'B.II.2', reporting: { statement: 'balance-sheet', line: 'Tangible assets', tags: ['fixed'] }, bank: null },
} as const;

describe('chart operations on the local engine', () => {
  it('creates an account idempotently by code and stores it under .chart/<name>', async () => {
    const accounts = cloudOf([ItalianGaap.grant().read().manage()]).chart(ItalianGaap).book('acme-srl');
    const created = unwrap(await accounts.create({ ...EQUIPMENT }).resolve());
    expect(created.outcome).toBe('created');
    expect(created.account).toMatchObject({ book: 'acme-srl', code: '1500', status: 'active', properties: EQUIPMENT.properties });
    expect(created.account.createdAt).toBe(created.account.updatedAt);
    expect(fs.existsSync(path.join(root, '.chart', 'italian-gaap'))).toBe(true);

    const again = unwrap(await accounts.create({ ...EQUIPMENT }).resolve());
    expect(again.outcome).toBe('existing');
    expect(again.account).toEqual(created.account);

    const withoutProperties = unwrap(await accounts.create({ code: '1500', name: 'Equipment', type: 'asset', normalBalance: 'debit', currency: 'EUR' }).resolve());
    expect(withoutProperties.outcome).toBe('existing');
  });

  it('refuses a create with other values as account-conflict naming the fields', async () => {
    const accounts = cloudOf([ItalianGaap.grant().manage()]).chart(ItalianGaap).book('acme-srl');
    unwrap(await accounts.create({ ...EQUIPMENT }).resolve());
    const error = errorOf(await accounts.create({ ...EQUIPMENT, type: 'liability', currency: 'USD' }).resolve());
    expect(error).toBeInstanceOf(WaldeChartError);
    expect((error as WaldeChartError).reason).toBe('account-conflict');
    expect(error.details?.fields).toEqual(['type', 'currency']);
    expect(error.message).toMatch(/different values of: type, currency$/);
  });

  it('refuses invalid fields with invalid-account before writing', async () => {
    const accounts = cloudOf([ItalianGaap.grant().manage()]).chart(ItalianGaap).book('acme-srl');
    for (const account of [
      { ...EQUIPMENT, code: 'bad code' },
      { ...EQUIPMENT, name: '' },
      { ...EQUIPMENT, type: 'asset-ish' },
      { ...EQUIPMENT, normalBalance: 'up' },
      { ...EQUIPMENT, currency: 'eur' },
    ]) {
      const error = errorOf(await accounts.create(account as never).resolve()) as WaldeChartError;
      expect(error.reason).toBe('invalid-account');
    }
    const badBook = errorOf(await cloudOf([ItalianGaap.grant().manage()]).chart(ItalianGaap).book('a#b').create({ ...EQUIPMENT }).resolve()) as WaldeChartError;
    expect(badBook.details?.field).toBe('book');
  });

  it('refuses properties the schema rejects and properties over 256 KB', async () => {
    const accounts = cloudOf([ItalianGaap.grant().manage()]).chart(ItalianGaap).book('acme-srl');
    const mismatch = errorOf(await accounts.create({ ...EQUIPMENT, properties: { reporting: { statement: 'cash', tags: [] } } } as never).resolve()) as WaldeChartError;
    expect(mismatch.reason).toBe('properties-schema-mismatch');
    expect(mismatch.message).toContain('reporting.statement');

    const large = cloudOf([UsGaap.grant().manage()]).chart(UsGaap).book('acme');
    const tooLarge = errorOf(await large.create({ ...EQUIPMENT, properties: { blob: 'x'.repeat(256 * 1024) } }).resolve()) as WaldeChartError;
    expect(tooLarge.reason).toBe('properties-too-large');
  });

  it('gets, lists in code order across pages, renames, sets, patches, deactivates and reactivates', async () => {
    const cloud = cloudOf([UsGaap.grant().read().manage()]);
    const accounts = cloud.chart(UsGaap).book('acme');
    for (const code of ['4000', '1200', '1500', '15000', '1590']) {
      unwrap(await accounts.create({ code, name: `Account ${code}`, type: 'asset', normalBalance: 'debit', currency: 'EUR', properties: { n: code } }).resolve());
    }
    const first = unwrap(await accounts.list().limit(2).resolve());
    expect(first.items.map((account) => account.code)).toEqual(['1200', '1500']);
    expect(first.items[1].properties).toEqual({ n: '1500' });
    const second = unwrap(await accounts.list().limit(2).cursor(first.nextCursor).resolve());
    expect(second.items.map((account) => account.code)).toEqual(['15000', '1590']);
    const third = unwrap(await accounts.list().limit(2).cursor(second.nextCursor).resolve());
    expect(third.items.map((account) => account.code)).toEqual(['4000']);
    expect(third.nextCursor).toBe('');

    expect(unwrap(await accounts.account('9999').get().resolve()).isNone()).toBe(true);
    const got = unwrap(await accounts.account('1500').get().resolve());
    expect(got.isSome() && got.value.name).toBe('Account 1500');

    expect(unwrap(await accounts.account('1500').rename({ name: 'Equipment and machinery' }).resolve()).name).toBe('Equipment and machinery');
    const set = unwrap(await accounts.account('1500').properties().set({ reporting: { tags: ['a', 'b'], line: 'Plant' }, keep: 1 }).resolve());
    expect(set.properties).toEqual({ reporting: { tags: ['a', 'b'], line: 'Plant' }, keep: 1 });
    const patched = unwrap(await accounts.account('1500').properties().patch({ reporting: { tags: ['fixed'], line: null }, bank: null } as never).resolve());
    expect(patched.properties).toEqual({ reporting: { tags: ['fixed'] }, keep: 1 });
    expect(unwrap(await accounts.account('1500').deactivate().resolve()).status).toBe('deactivated');
    expect(unwrap(await accounts.account('1500').deactivate().resolve()).status).toBe('deactivated');
    expect(unwrap(await accounts.account('1500').reactivate().resolve()).status).toBe('active');
  });

  it('answers account-not-found for a mutation on a missing code', async () => {
    const account = cloudOf([UsGaap.grant().manage()]).chart(UsGaap).book('acme').account('404');
    for (const result of [
      await account.rename({ name: 'x' }).resolve(),
      await account.properties().set({}).resolve(),
      await account.properties().patch({}).resolve(),
      await account.deactivate().resolve(),
    ]) {
      expect((errorOf(result) as WaldeChartError).reason).toBe('account-not-found');
    }
  });

  it('runs the upgrade chain on read', async () => {
    const definition = new ChartDefinitionReader().fromClass(ItalianGaap);
    const factory = new LocalFileStoreEngineFactory({ root, definitions: [] });
    const engine = unwrap(await factory.engineOf(definition.table));
    const key = (sk: string): StoreKey => ({ name: 'pk', value: 'acme-srl', sort: { name: 'sk', value: sk } });
    unwrap(await engine.put(key('A#1000'), { code: '1000', name: 'Cash', type: 'asset', normalBalance: 'debit', currency: 'EUR', status: 'active', createdAt: 't', updatedAt: 't', schemaVersion: 1 }));
    unwrap(await engine.put(key('A#1000#P'), { propertiesJson: JSON.stringify({ taxCode: 'C.IV' }), propertiesVersion: '2026-12-18', revision: 1, updatedAt: 't', schemaVersion: 1 }));
    const read = unwrap(await cloudOf([ItalianGaap.grant().read()], factory).chart(ItalianGaap).book('acme-srl').account('1000').get().resolve());
    expect(read.isSome() && read.value.properties).toEqual({ taxCode: 'C.IV', reporting: { statement: 'balance-sheet', tags: ['upgraded'] } });
  });

  it('refuses an operation the grants do not cover with WaldeChartAccessError', async () => {
    const readOnly = cloudOf([UsGaap.grant().read()]).chart(UsGaap).book('acme');
    const error = errorOf(await readOnly.create({ ...EQUIPMENT }).resolve());
    expect(error).toBeInstanceOf(WaldeChartAccessError);
    expect(error.message).toContain('UsGaap.grant().manage()');
    const other = errorOf(await cloudOf([UsGaap.grant().read()]).chart(ItalianGaap).book('acme').list().resolve());
    expect(other).toBeInstanceOf(WaldeChartAccessError);
  });
});

describe('patch revision retry', () => {
  function racingFactory(losses: number): { factory: IStoreEngineFactory; updates: () => number } {
    const local = new LocalFileStoreEngineFactory({ root, definitions: [] });
    let lost = 0;
    let updates = 0;
    const factory: IStoreEngineFactory = {
      engineOf: async (table) => {
        const result = await local.engineOf(table);
        if (result.isErr()) {
          return result;
        }
        const engine = result.unwrap();
        const racing: IStoreEngine = Object.assign(Object.create(Object.getPrototypeOf(engine)), engine, {
          update: async (input: StoreEngineUpdate) => {
            updates += 1;
            if (input.when?.kind === 'compare' && lost < losses) {
              lost += 1;
              // A concurrent writer bumps the revision first.
              await engine.update({ key: input.key, set: {}, add: { revision: 1 } });
            }
            return await engine.update(input);
          },
        });
        return ok(racing);
      },
      transactionEngine: () => local.transactionEngine(),
    };
    return { factory, updates: () => updates };
  }

  async function seed(factory: IStoreEngineFactory): Promise<void> {
    const definition = new ChartDefinitionReader().fromClass(UsGaap);
    unwrap(await new CreateAccount({ engineFactory: factory, grants: WaldeGrantSet.fromPermissions([UsGaap.grant().manage()], 'Books') })
      .execute({ definition, book: 'acme', account: { code: '6100', name: 'Rent', type: 'expense', normalBalance: 'debit', currency: 'EUR', properties: { a: 1 } } }));
  }

  it('retries a patch that lost the race and commits on the new revision', async () => {
    const { factory } = racingFactory(2);
    await seed(factory);
    const definition = new ChartDefinitionReader().fromClass(UsGaap);
    const sleeps: number[] = [];
    const patched = unwrap(await new PatchAccountProperties({
      engineFactory: factory,
      grants: WaldeGrantSet.fromPermissions([UsGaap.grant().manage()], 'Books'),
      sleep: async (ms) => { sleeps.push(ms); },
      random: () => 0.5,
    }).execute({ definition, book: 'acme', code: '6100', patch: { b: 2 } }));
    expect(patched.properties).toEqual({ a: 1, b: 2 });
    expect(sleeps).toEqual([12, 25]);
  });

  it('resolves to contention after the retry budget', async () => {
    const { factory } = racingFactory(100);
    await seed(factory);
    const definition = new ChartDefinitionReader().fromClass(UsGaap);
    const error = errorOf(await new PatchAccountProperties({
      engineFactory: factory,
      grants: WaldeGrantSet.fromPermissions([UsGaap.grant().manage()], 'Books'),
      sleep: async () => undefined,
    }).execute({ definition, book: 'acme', code: '6100', patch: { b: 2 } })) as WaldeChartError;
    expect(error.reason).toBe('contention');
    expect(error.details?.attempts).toBe(8);
  });
});
