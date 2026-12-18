import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from './resource-names';
import { WaldeChartOfAccounts } from './chart-of-accounts';
import { ChartDefinition } from './chart-definition';
import type { ChartPropertiesVersions } from './chart-definition';
import { WaldeStoreVersion, assertWaldeStoreVersionChain } from './store-version';

const CHART_FILE_EXTENSION = '.ts';

/**
 * The rules the push enforces on a chart file, in the words its refusal
 * messages quote.
 */
const CHART_FILE_RULES: Readonly<Record<number, string>> = Object.freeze({
  1: 'export exactly one class that extends WaldeChartOfAccounts, by name and never as the default export (the file may also export version classes, constants and types)',
  2: 'name the class that extends WaldeChartOfAccounts as the PascalCase form of the file name',
  3: 'declare terminationProtection as WaldeChartOfAccounts.TERMINATION_PROTECTION_ENABLED or WaldeChartOfAccounts.TERMINATION_PROTECTION_DISABLED',
  4: 'declare properties as WaldeChartOfAccounts.ANY or as the list WaldeChartOfAccounts.versions(...) builds: version classes, latest first, each with a unique schemaVersion and a schema exposing safeParse, and an upgrade on every class but the first',
});

type ReportViolation = (rule: number, detail: string) => WaldeConfigurationError;

export function isWaldeChartClass(value: unknown): value is typeof WaldeChartOfAccounts {
  return typeof value === 'function'
    && value !== WaldeChartOfAccounts
    && (value as { prototype?: unknown }).prototype instanceof WaldeChartOfAccounts;
}

function isVersionClass(value: unknown): boolean {
  return typeof value === 'function'
    && value !== WaldeStoreVersion
    && (value as { prototype?: unknown }).prototype instanceof WaldeStoreVersion;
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
    `Chart file "${filePath}" breaks rule ${rule}: a chart file must ${CHART_FILE_RULES[rule]}. ${detail}`,
    { filePath, rule },
  );
}

function classViolation(chartClass: typeof WaldeChartOfAccounts): ReportViolation {
  return (rule, detail): WaldeConfigurationError => new WaldeConfigurationError(
    `Chart class "${chartClass.name}" breaks rule ${rule}: a chart must ${CHART_FILE_RULES[rule]}. ${detail}`,
    { chartClass: chartClass.name, rule },
  );
}

function readPropertiesSetting(raw: unknown, report: ReportViolation): ChartPropertiesVersions {
  if (raw === WaldeChartOfAccounts.ANY) {
    return WaldeChartOfAccounts.ANY;
  }
  if (!Array.isArray(raw)) {
    throw report(4, `Received ${describeValue(raw)} where WaldeChartOfAccounts.ANY or WaldeChartOfAccounts.versions(...) was expected.`);
  }
  if (raw.length === 0) {
    throw report(4, 'The version list is empty: declare the current version first, or WaldeChartOfAccounts.ANY when the properties validate nothing.');
  }
  const notVersions = raw.filter((version): boolean => !isVersionClass(version));
  if (notVersions.length > 0) {
    throw report(4, `Every entry must be a class that extends WaldeStoreVersion; received ${notVersions.map(describeValue).join(', ')}.`);
  }
  try {
    assertWaldeStoreVersionChain(raw);
  } catch (error) {
    if (error instanceof WaldeConfigurationError) {
      throw report(4, error.message);
    }
    throw error;
  }
  return raw as readonly (typeof WaldeStoreVersion)[];
}

function readSettings(chartClass: typeof WaldeChartOfAccounts, report: ReportViolation): { terminationProtection: boolean; versions: ChartPropertiesVersions } {
  const settings = chartClass as unknown as Record<string, unknown>;
  const terminationProtection = settings.terminationProtection;
  if (terminationProtection !== true && terminationProtection !== false) {
    throw report(3, `terminationProtection is ${describeValue(terminationProtection)}.`);
  }
  return { terminationProtection, versions: readPropertiesSetting(settings.properties, report) };
}

function chartNameFromFilePath(filePath: string): string {
  const fileName = filePath.split(/[\\/]/).pop() ?? '';
  const chartName = fileName.endsWith(CHART_FILE_EXTENSION) ? fileName.slice(0, -CHART_FILE_EXTENSION.length) : '';
  if (!RESOURCE_NAME_PATTERN.test(chartName)) {
    throw new WaldeConfigurationError(
      `Chart file "${filePath}" breaks the chart name rule: a chart is named by its file, "<name>.ts", where <name> is one to sixty lowercase letters, digits or dashes and never starts or ends with a dash.`,
      { filePath },
    );
  }
  return chartName;
}

/**
 * `ChartDefinitionReader` turns a chart into data, as `StoreDefinitionReader`
 * does for stores. `fromModule` reads a chart file at push time and names
 * the chart by its file; `fromClass` reads a chart class at run time and
 * names it by its class (`ItalianGaap` is `italian-gaap`). Both throw
 * `WaldeConfigurationError` naming the file or class and the broken rule.
 */
export class ChartDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): ChartDefinition {
    const report = fileViolation(filePath);
    const name = chartNameFromFilePath(filePath);
    const defaultExport = (moduleNamespace as { default?: unknown }).default;
    if (isWaldeChartClass(defaultExport)) {
      throw report(1, `The chart class "${defaultExport.name}" is the default export; export it by name instead.`);
    }
    const chartClasses = Object.values(moduleNamespace as Record<string, unknown>).filter(isWaldeChartClass);
    if (chartClasses.length === 0) {
      throw report(1, 'The file exports no class that extends WaldeChartOfAccounts.');
    }
    if (chartClasses.length > 1) {
      throw report(1, `The file exports ${chartClasses.length} classes that extend WaldeChartOfAccounts (${chartClasses.map((chartClass): string => `"${chartClass.name}"`).join(', ')}); export exactly one.`);
    }
    const chartClass = chartClasses[0];
    const expected = kebabToPascal(name);
    if (chartClass.name !== expected) {
      throw report(2, `For "${name}.ts" the class must be named "${expected}"; found "${chartClass.name || '(anonymous)'}".`);
    }
    const settings = readSettings(chartClass, report);
    return new ChartDefinition({ chartClass, name, ...settings });
  }

  fromClass(chartClass: unknown): ChartDefinition {
    if (!isWaldeChartClass(chartClass)) {
      throw new WaldeConfigurationError(
        `this.cloud().chart(...) requires a chart class: a class that extends WaldeChartOfAccounts, exported by name from a file under dev/cloud/src/charts. Received ${describeValue(chartClass)}.`,
      );
    }
    const name = pascalToKebab(chartClass.name);
    if (!RESOURCE_NAME_PATTERN.test(name)) {
      throw new WaldeConfigurationError(
        `this.cloud().chart(...) cannot derive a chart name from the class "${chartClass.name || '(anonymous)'}": "${name}" is not one to sixty lowercase letters, digits or dashes that never start or end with a dash.`,
        { chartClass: chartClass.name, chartName: name },
      );
    }
    const settings = readSettings(chartClass, classViolation(chartClass));
    return new ChartDefinition({ chartClass, name, ...settings });
  }
}
