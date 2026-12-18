import { describe, expect, it } from 'vitest';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeChartOfAccounts } from '../chart-of-accounts';
import { WaldeLedger } from '../ledger';
import { LedgerDefinitionReader } from '../ledger-definition-reader';
import { readLedgerModule } from '@/sdk/domain/interactors/cloud/read-ledger-module';
import { findGrantKind } from '../grant/grant-kinds';

class ItalianGaap extends WaldeChartOfAccounts {}
class UsGaap extends WaldeChartOfAccounts {}

class Books extends WaldeLedger {
  static readonly chart = ItalianGaap;
}

class UsBooks extends WaldeLedger {
  static readonly chart = UsGaap;
  static readonly terminationProtection = WaldeLedger.TERMINATION_PROTECTION_DISABLED;
}

class NoChart extends WaldeLedger {}

class NotAChart extends WaldeLedger {
  static readonly chart = class Plain {} as unknown as typeof ItalianGaap;
}

class BadProtection extends WaldeLedger {
  static readonly chart = ItalianGaap;
  static readonly terminationProtection = 'yes' as unknown as boolean;
}

const reader = new LedgerDefinitionReader();

describe('LedgerDefinitionReader', () => {
  it('reads a ledger with its defaults and its chart, named by its file', () => {
    const definition = reader.fromModule({ Books }, '/p/dev/cloud/src/ledgers/books.ts');
    expect(definition.name).toBe('books');
    expect(definition.terminationProtection).toBe(true);
    expect(definition.chart.name).toBe('italian-gaap');
    expect(definition.chart.chartClass).toBe(ItalianGaap);
    expect(definition.journalTable).toEqual({ resourceKind: 'ledger', name: 'books-journal', partitionKey: 'pk', sortKey: 'sk', indexes: [] });
    expect(definition.balancesTable).toEqual({ resourceKind: 'ledger', name: 'books-balances', partitionKey: 'pk', sortKey: 'sk', indexes: [] });
    expect(definition.chartTable.name).toBe('italian-gaap');
  });

  it('reads the termination protection and names a class by its kebab-case form', () => {
    const definition = reader.fromClass(UsBooks);
    expect(definition.name).toBe('us-books');
    expect(definition.terminationProtection).toBe(false);
    expect(definition.chart.name).toBe('us-gaap');
  });

  it('refuses a ledger that declares no chart', () => {
    expect(() => reader.fromModule({ NoChart }, '/p/dev/cloud/src/ledgers/no-chart.ts')).toThrow(/rule 4.*declares no chart/);
    expect(() => reader.fromClass(NoChart)).toThrow(WaldeConfigurationError);
  });

  it('refuses a chart that is not a WaldeChartOfAccounts subclass', () => {
    expect(() => reader.fromClass(NotAChart)).toThrow(/rule 4.*"Plain"/);
  });

  it('refuses a termination protection that is not a boolean', () => {
    expect(() => reader.fromClass(BadProtection)).toThrow(/rule 3/);
  });

  it('enforces the file rules: one class by name, named after the file', () => {
    expect(() => reader.fromModule({}, '/p/dev/cloud/src/ledgers/books.ts')).toThrow(/rule 1.*exports no class/);
    expect(() => reader.fromModule({ default: Books }, '/p/dev/cloud/src/ledgers/books.ts')).toThrow(/rule 1.*default export/);
    expect(() => reader.fromModule({ Books, UsBooks }, '/p/dev/cloud/src/ledgers/books.ts')).toThrow(/rule 1.*2 classes/);
    expect(() => reader.fromModule({ Books }, '/p/dev/cloud/src/ledgers/journal.ts')).toThrow(/rule 2.*"Journal"/);
    expect(() => reader.fromModule({ Books }, '/p/dev/cloud/src/ledgers/Books.ts')).toThrow(/ledger name rule/);
  });

  it('refuses a value that is not a ledger class at run time', () => {
    expect(() => reader.fromClass(ItalianGaap)).toThrow(/requires a ledger class/);
  });
});

describe('readLedgerModule', () => {
  it('answers the ledger as plain data', () => {
    expect(readLedgerModule({ Books }, '/p/dev/cloud/src/ledgers/books.ts', [ItalianGaap, UsGaap])).toEqual({
      name: 'books', chart: 'italian-gaap', terminationProtection: true,
    });
  });

  it('refuses a chart class that is not one of the project charts, compared by identity', () => {
    class ItalianGaapCopy extends WaldeChartOfAccounts {}
    expect(() => readLedgerModule({ Books }, '/p/dev/cloud/src/ledgers/books.ts', [ItalianGaapCopy]))
      .toThrow(/names the chart class "ItalianGaap", which is not a chart of the project/);
  });
});

describe('the ledger grant', () => {
  it('is registered with read and post, in canonical order', () => {
    const kind = findGrantKind('ledger');
    expect(kind?.capabilities).toEqual(['read', 'post']);
    expect(kind?.isResource(Books)).toBe(true);
    expect(kind?.resourceName(UsBooks)).toBe('us-books');
    expect(Books.grant().post().read().capabilities).toEqual(['read', 'post']);
  });
});
