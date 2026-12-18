import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { WaldeChartOfAccounts } from '../chart-of-accounts';
import { ChartDefinitionReader } from '../chart-definition-reader';
import { WaldeStoreVersion } from '../store-version';
import { chartTableName } from '../resource-names';
import { readChartModule } from '@/sdk/domain/interactors/cloud/read-chart-module';
import { findGrantKind } from '../grant/grant-kinds';
import { WaldeGrantSet } from '../grant/walde-grant-set';

class AccountProperties20261219 extends WaldeStoreVersion {
  static readonly schemaVersion = '2026-12-19';
  static readonly schema = z.object({ taxCode: z.string().optional() });
}

class ItalianGaap extends WaldeChartOfAccounts {
  static readonly properties = WaldeChartOfAccounts.versions(AccountProperties20261219);
}

class UsGaap extends WaldeChartOfAccounts {}

class Unprotected extends WaldeChartOfAccounts {
  static readonly terminationProtection = WaldeChartOfAccounts.TERMINATION_PROTECTION_DISABLED;
}

const reader = new ChartDefinitionReader();

describe('ChartDefinitionReader', () => {
  it('reads an empty chart with its defaults, named by its file', () => {
    const definition = reader.fromModule({ UsGaap }, '/p/dev/cloud/src/charts/us-gaap.ts');
    expect(definition.name).toBe('us-gaap');
    expect(definition.terminationProtection).toBe(true);
    expect(definition.versions).toBe(WaldeChartOfAccounts.ANY);
    expect(definition.currentVersion).toBe('');
    expect(definition.table).toEqual({ resourceKind: 'chart', name: 'us-gaap', partitionKey: 'pk', sortKey: 'sk', indexes: [] });
  });

  it('reads the settings and names a class by its kebab-case form', () => {
    expect(reader.fromClass(ItalianGaap).name).toBe('italian-gaap');
    expect(reader.fromClass(ItalianGaap).currentVersion).toBe('2026-12-19');
    expect(reader.fromModule({ Unprotected }, 'unprotected.ts').terminationProtection).toBe(false);
  });

  it('refuses a file whose class is not named after it, a default export, two charts, and none', () => {
    expect(() => reader.fromModule({ UsGaap }, 'italian-gaap.ts')).toThrow(/rule 2.*"ItalianGaap"/);
    expect(() => reader.fromModule({ default: UsGaap }, 'us-gaap.ts')).toThrow(/rule 1/);
    expect(() => reader.fromModule({ UsGaap, ItalianGaap }, 'us-gaap.ts')).toThrow(/rule 1/);
    expect(() => reader.fromModule({}, 'us-gaap.ts')).toThrow(WaldeConfigurationError);
    expect(() => reader.fromModule({ UsGaap }, 'Us_Gaap.ts')).toThrow(/chart name rule/);
  });

  it('refuses properties that are not ANY or a version chain, and a non-boolean protection', () => {
    class BadProperties extends WaldeChartOfAccounts {
      static readonly properties = [] as never;
    }
    class BadProtection extends WaldeChartOfAccounts {
      static readonly terminationProtection = 'yes' as never;
    }
    expect(() => reader.fromClass(BadProperties)).toThrow(/rule 4/);
    expect(() => reader.fromClass(BadProtection)).toThrow(/rule 3/);
    expect(() => reader.fromClass(class NotAChart {})).toThrow(/requires a chart class/);
  });

  it('exports the current properties version to JSON Schema for the push', () => {
    expect(readChartModule({ UsGaap }, 'us-gaap.ts')).toEqual({
      name: 'us-gaap',
      terminationProtection: true,
      properties: { version: '', jsonSchema: {}, complete: true },
    });
    const italian = readChartModule({ ItalianGaap }, 'italian-gaap.ts');
    expect(italian.properties.version).toBe('2026-12-19');
    expect(italian.properties.complete).toBe(true);
    expect(italian.properties.jsonSchema).toMatchObject({ type: 'object', properties: { taxCode: { type: 'string' } } });
  });

  it('validates and serializes properties against the current version', () => {
    const definition = reader.fromClass(ItalianGaap);
    expect(definition.prepareProperties({ taxCode: 'B.II.2' }).unwrap()).toEqual({ value: { taxCode: 'B.II.2' }, json: '{"taxCode":"B.II.2"}', version: '2026-12-19' });
    expect(definition.prepareProperties({ taxCode: 1 }).unwrapErr().reason).toBe('properties-schema-mismatch');
    expect(definition.prepareProperties([]).unwrapErr().reason).toBe('invalid-account');
  });

  it('names the table and registers the chart grant kind', () => {
    expect(chartTableName('s1a2b3', 'italian-gaap')).toBe('s1a2b3-chart-italian-gaap');
    expect(findGrantKind('chart')?.capabilities).toEqual(['read', 'manage']);
    const grants = WaldeGrantSet.fromPermissions([ItalianGaap.grant().manage(), ItalianGaap.grant().read()], 'OpenCompany');
    expect(grants.entries()).toEqual([{ kind: 'chart', name: 'italian-gaap', capabilities: ['read', 'manage'] }]);
    expect(() => WaldeGrantSet.fromPermissions([ItalianGaap.grant()], 'OpenCompany')).toThrow(WaldeConfigurationError);
  });
});
