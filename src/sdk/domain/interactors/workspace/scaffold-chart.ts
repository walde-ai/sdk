import * as path from 'path';

import { Result, err, ok } from '@/std';
import { RESOURCE_NAME_PATTERN, kebabToPascal } from '@/sdk/domain/entities/resource-names';
import { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

const CHARTS_RELATIVE_PATH = 'dev/cloud/src/charts';

export interface ScaffoldChartParams {
  /** The chart's name, which is its file's name: `italian-gaap`. */
  name: string;
  /** Absolute path to the project root (the folder containing walde.json) */
  targetPath: string;
}

/** The relative path of a chart's file: `dev/cloud/src/charts/<name>.ts`. */
export function chartFileRelativePath(name: string): string {
  return `${CHARTS_RELATIVE_PATH}/${name}.ts`;
}

/**
 * The default chart file: the import of `WaldeChartOfAccounts`, the class
 * named as the PascalCase form of the file name, and a comment listing the
 * settings a developer may override and how handlers grant access.
 */
function buildChartFileContent(className: string): string {
  return [
    "import { WaldeChartOfAccounts } from '@walde.ai/sdk';",
    '',
    '// A chart keeps termination protection and accepts any JSON object as the',
    "// properties of an account. Override the settings you need:",
    '//   static readonly properties = WaldeChartOfAccounts.versions(AccountProperties20261219);',
    '//   static readonly terminationProtection = WaldeChartOfAccounts.TERMINATION_PROTECTION_DISABLED;',
    `// Handlers reach this chart through this.cloud().chart(${className}).book(id) after granting it in readonly permissions, e.g. ${className}.grant().read().manage().`,
    `export class ${className} extends WaldeChartOfAccounts {}`,
    '',
  ].join('\n');
}

/**
 * Scaffolds a chart file, the sibling of `ScaffoldStore`. It refuses a name
 * that is not a chart name and a file that exists, creates the charts
 * directory when it is missing, and writes the one file.
 */
export class ScaffoldChart {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldChartParams): Promise<Result<void, string>> {
    if (typeof params.name !== 'string' || !RESOURCE_NAME_PATTERN.test(params.name)) {
      return err(`walde chart create requires the chart's name: one to sixty lowercase letters, digits or dashes that never start or end with a dash (italian-gaap); received "${String(params.name)}".`);
    }
    const relativePath = chartFileRelativePath(params.name);
    const filePath = path.join(params.targetPath, relativePath);
    try {
      if (await this.scaffoldingRepo.fileExists(filePath)) {
        return err(`A chart file already exists at ${relativePath}; choose another name or edit the existing chart.`);
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(filePath));
      await this.scaffoldingRepo.writeFile(filePath, buildChartFileContent(kebabToPascal(params.name)));
      return ok(undefined);
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the chart');
    }
  }
}
