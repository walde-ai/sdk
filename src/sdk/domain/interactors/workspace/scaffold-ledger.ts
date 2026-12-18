import * as path from 'path';

import { Result, err, ok } from '@/std';
import { RESOURCE_NAME_PATTERN, kebabToPascal } from '@/sdk/domain/entities/resource-names';
import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { chartFileRelativePath } from './scaffold-chart';

const LEDGERS_RELATIVE_PATH = 'dev/cloud/src/ledgers';

export interface ScaffoldLedgerParams {
  /** The ledger's name, which is its file's name: `books`. */
  name: string;
  /** The name of the chart the ledger posts against, an existing chart file's name: `italian-gaap`. */
  chart: string;
  /** Absolute path to the project root (the folder containing walde.json) */
  targetPath: string;
}

/** The relative path of a ledger's file: `dev/cloud/src/ledgers/<name>.ts`. */
export function ledgerFileRelativePath(name: string): string {
  return `${LEDGERS_RELATIVE_PATH}/${name}.ts`;
}

/**
 * The default ledger file: the import of `WaldeLedger` and of the chart
 * class from its file, and the class named as the PascalCase form of the
 * file name, naming its chart.
 */
export function buildLedgerFileContent(className: string, chart: string): string {
  const chartClassName = kebabToPascal(chart);
  return [
    "import { WaldeLedger } from '@walde.ai/sdk';",
    `import { ${chartClassName} } from '../charts/${chart}';`,
    '',
    `export class ${className} extends WaldeLedger {`,
    `  static readonly chart = ${chartClassName};`,
    '}',
    '',
  ].join('\n');
}

/**
 * Scaffolds a ledger file, the sibling of `ScaffoldChart`. It refuses a
 * name or a chart name that is not a resource name, a ledger file that
 * exists, and a chart whose file `dev/cloud/src/charts/<chart>.ts` does not
 * exist, creates the ledgers directory when it is missing, and writes the
 * one file.
 */
export class ScaffoldLedger {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldLedgerParams): Promise<Result<void, string>> {
    if (typeof params.name !== 'string' || !RESOURCE_NAME_PATTERN.test(params.name)) {
      return err(`walde ledger create requires the ledger's name: one to sixty lowercase letters, digits or dashes that never start or end with a dash (books); received "${String(params.name)}".`);
    }
    if (typeof params.chart !== 'string' || !RESOURCE_NAME_PATTERN.test(params.chart)) {
      return err(`walde ledger create requires --chart, the name of a chart of the project: one to sixty lowercase letters, digits or dashes that never start or end with a dash (italian-gaap); received "${String(params.chart)}".`);
    }
    const relativePath = ledgerFileRelativePath(params.name);
    const filePath = path.join(params.targetPath, relativePath);
    const chartRelativePath = chartFileRelativePath(params.chart);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`A ledger file already exists at ${relativePath}; choose another name or edit the existing ledger.`);
      }
      if (!(await this.scaffoldingRepo.fileExists(path.join(params.targetPath, chartRelativePath)))) {
        return err(`No chart "${params.chart}" in this project: ${chartRelativePath} does not exist. Create it with walde chart create ${params.chart}.`);
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildLedgerFileContent(kebabToPascal(params.name), params.chart));
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the ledger');
    }
  }
}
