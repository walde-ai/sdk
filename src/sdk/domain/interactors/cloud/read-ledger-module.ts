import type { CloudLedgerDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { LedgerDefinitionReader } from '@/sdk/domain/entities/ledger-definition-reader';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

/**
 * Validate a ledger module and return its definition as plain data: the
 * ledger's name, the name of its chart, and its termination protection. The
 * push's generated descriptor entry calls this for every ledger file inside
 * the child process, with the chart classes the project's chart files
 * exported: a ledger's chart must be one of them, compared by class
 * identity, so a chart class declared elsewhere (or a copy of one) is
 * refused naming the ledger file.
 */
export function readLedgerModule(
  moduleNamespace: object,
  filePath: string,
  projectChartClasses?: readonly unknown[],
): CloudLedgerDescriptor {
  const definition = new LedgerDefinitionReader().fromModule(moduleNamespace, filePath);
  if (projectChartClasses !== undefined && !projectChartClasses.includes(definition.chart.chartClass)) {
    throw new WaldeConfigurationError(
      `Ledger file "${filePath}" names the chart class "${definition.chart.chartClass.name}", which is not a chart of the project: a ledger's chart must be the class exported by a file under dev/cloud/src/charts, imported from that file.`,
      { filePath, chartClass: definition.chart.chartClass.name },
    );
  }
  return Object.freeze({
    name: definition.name,
    chart: definition.chart.name,
    terminationProtection: definition.terminationProtection,
  });
}
