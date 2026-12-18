import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from './resource-names';
import { WaldeLedger } from './ledger';
import { LedgerDefinition } from './ledger-definition';
import { ChartDefinitionReader, isWaldeChartClass } from './chart-definition-reader';
import type { ChartDefinition } from './chart-definition';

const LEDGER_FILE_EXTENSION = '.ts';

/**
 * The rules the push enforces on a ledger file, in the words its refusal
 * messages quote.
 */
const LEDGER_FILE_RULES: Readonly<Record<number, string>> = Object.freeze({
  1: 'export exactly one class that extends WaldeLedger, by name and never as the default export (the file may also export constants and types)',
  2: 'name the class that extends WaldeLedger as the PascalCase form of the file name',
  3: 'declare terminationProtection as WaldeLedger.TERMINATION_PROTECTION_ENABLED or WaldeLedger.TERMINATION_PROTECTION_DISABLED',
  4: 'declare chart as a chart class: a class that extends WaldeChartOfAccounts, imported from a file under dev/cloud/src/charts',
});

type ReportViolation = (rule: number, detail: string) => WaldeConfigurationError;

export function isWaldeLedgerClass(value: unknown): value is typeof WaldeLedger {
  return typeof value === 'function'
    && value !== WaldeLedger
    && (value as { prototype?: unknown }).prototype instanceof WaldeLedger;
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (value === null) {
    return 'null';
  }
  return Array.isArray(value) ? 'an array' : typeof value;
}

function fileViolation(filePath: string): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `Ledger file "${filePath}" breaks rule ${rule}: a ledger file must ${LEDGER_FILE_RULES[rule]}. ${detail}`,
    { filePath, rule },
  );
}

function classViolation(ledgerClass: typeof WaldeLedger): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `Ledger class "${ledgerClass.name}" breaks rule ${rule}: a ledger must ${LEDGER_FILE_RULES[rule]}. ${detail}`,
    { ledgerClass: ledgerClass.name, rule },
  );
}

function readSettings(ledgerClass: typeof WaldeLedger, report: ReportViolation): { terminationProtection: boolean; chart: ChartDefinition } {
  const settings = ledgerClass as unknown as Record<string, unknown>;
  const terminationProtection = settings.terminationProtection;
  if (terminationProtection !== true && terminationProtection !== false) {
    throw report(3, `terminationProtection is ${describeValue(terminationProtection)}.`);
  }
  const chart = settings.chart;
  if (!isWaldeChartClass(chart)) {
    throw report(4, chart === undefined
      ? 'The class declares no chart: add `static readonly chart = <Chart>;`.'
      : `chart is ${describeValue(chart)}.`);
  }
  return { terminationProtection, chart: new ChartDefinitionReader().fromClass(chart) };
}

function ledgerNameFromFilePath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  const ledgerName = fileName.endsWith(LEDGER_FILE_EXTENSION) ? fileName.slice(0, -LEDGER_FILE_EXTENSION.length) : '';
  if (!RESOURCE_NAME_PATTERN.test(ledgerName)) {
    throw new WaldeConfigurationError(
      `Ledger file "${filePath}" breaks the ledger name rule: a ledger is named by its file, "<name>.ts", where <name> is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash.`,
      { filePath },
    );
  }
  return ledgerName;
}

/**
 * `LedgerDefinitionReader` turns a ledger into data, as
 * `StoreDefinitionReader` does for stores. `fromModule` reads a ledger file
 * at push time and names the ledger by its file; `fromClass` reads a ledger
 * class at run time and names it by its class (`UsBooks` is `us-books`).
 * Both check that `chart` is a `WaldeChartOfAccounts` subclass and read it
 * with the `ChartDefinitionReader`, and throw `WaldeConfigurationError`
 * naming the file or class and the broken rule.
 */
export class LedgerDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): LedgerDefinition {
    const report = fileViolation(filePath);
    const name = ledgerNameFromFilePath(filePath);
    const defaultExport = (moduleNamespace as { default?: unknown }).default;
    if (isWaldeLedgerClass(defaultExport)) {
      throw report(1, `The ledger class "${defaultExport.name}" is the default export; export it by name instead.`);
    }
    const ledgerClasses = Object.values(moduleNamespace as Record<string, unknown>).filter(isWaldeLedgerClass);
    if (ledgerClasses.length === 0) {
      throw report(1, 'The file exports no class that extends WaldeLedger.');
    }
    if (ledgerClasses.length > 1) {
      throw report(1, `The file exports ${ledgerClasses.length} classes that extend WaldeLedger (${ledgerClasses.map((ledgerClass): string => `"${ledgerClass.name}"`).join(', ')}); export exactly one.`);
    }
    const ledgerClass = ledgerClasses[0];
    const expected = kebabToPascal(name);
    if (ledgerClass.name !== expected) {
      throw report(2, `For "${name}.ts" the class must be named "${expected}"; found "${ledgerClass.name || '(anonymous)'}".`);
    }
    const settings = readSettings(ledgerClass, report);
    return new LedgerDefinition({ ledgerClass, name, ...settings });
  }

  fromClass(ledgerClass: unknown): LedgerDefinition {
    if (!isWaldeLedgerClass(ledgerClass)) {
      throw new WaldeConfigurationError(
        `this.cloud().ledger(...) requires a ledger class: a class that extends WaldeLedger, exported by name from a file under dev/cloud/src/ledgers. Received ${describeValue(ledgerClass)}.`,
      );
    }
    const name = pascalToKebab(ledgerClass.name);
    if (!RESOURCE_NAME_PATTERN.test(name)) {
      throw new WaldeConfigurationError(
        `this.cloud().ledger(...) cannot derive a ledger name from the class "${ledgerClass.name || '(anonymous)'}": "${name}" is not one to sixty lowercase letters, digits or dashes that never start or end with a dash.`,
        { ledgerClass: ledgerClass.name, ledgerName: name },
      );
    }
    const settings = readSettings(ledgerClass, classViolation(ledgerClass));
    return new LedgerDefinition({ ledgerClass, name, ...settings });
  }
}
