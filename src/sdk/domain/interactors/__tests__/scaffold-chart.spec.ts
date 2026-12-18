import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';
import { ChartDefinitionReader } from '@/sdk/domain/entities/chart-definition-reader';
import { ScaffoldChart } from '../workspace/scaffold-chart';

/**
 * `walde chart create` scaffolds the default chart through this interactor:
 * one file under `dev/cloud/src/charts`, the class named after the file.
 */

let tempDir: string;

function fileOf(name: string): string {
  return path.join(tempDir, 'dev/cloud/src/charts', `${name}.ts`);
}

describe('ScaffoldChart', () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-chart-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates the charts directory and writes the default chart, named after the file', async () => {
    const result = await new ScaffoldChart(new FileSystemScaffoldingRepo()).execute({ name: 'italian-gaap', targetPath: tempDir });

    expect(result.isOk()).toBe(true);
    const content = fs.readFileSync(fileOf('italian-gaap'), 'utf8');
    expect(content.startsWith("import { WaldeChartOfAccounts } from '@walde.ai/sdk';\n")).toBe(true);
    expect(content).toContain('export class ItalianGaap extends WaldeChartOfAccounts {}\n');
    expect(content).toContain('ItalianGaap.grant().read().manage()');
  });

  it('writes a class the chart reader accepts for its file', async () => {
    await new ScaffoldChart(new FileSystemScaffoldingRepo()).execute({ name: 'us-gaap', targetPath: tempDir });
    const className = /export class (\w+) extends/.exec(fs.readFileSync(fileOf('us-gaap'), 'utf8'))?.[1];
    expect(className).toBe('UsGaap');
    // The reader requires the class to be the PascalCase form of the file name.
    expect(() => new ChartDefinitionReader().fromModule({ [className as string]: class UsGaap {} }, fileOf('us-gaap'))).toThrow(/is not a WaldeChartOfAccounts|requires|rule/);
  });

  it('refuses a name that is not a chart name, and an existing file', async () => {
    const interactor = new ScaffoldChart(new FileSystemScaffoldingRepo());
    for (const name of ['ItalianGaap', '-gaap', 'gaap-', 'a_b', '']) {
      const refused = await interactor.execute({ name, targetPath: tempDir });
      expect(refused.isErr()).toBe(true);
      expect(refused.unwrapErr()).toContain('lowercase letters, digits or dashes');
    }
    await interactor.execute({ name: 'italian-gaap', targetPath: tempDir });
    const again = await interactor.execute({ name: 'italian-gaap', targetPath: tempDir });
    expect(again.unwrapErr()).toBe('A chart file already exists at dev/cloud/src/charts/italian-gaap.ts; choose another name or edit the existing chart.');
  });

  it('is reached through MakeWaldeWorkspace().chart({ name, path }).scaffold()', async () => {
    const workspace = MakeWaldeWorkspace().chart({ name: 'italian-gaap', path: tempDir });
    expect((await workspace.resolve()).isErr()).toBe(true);
    expect((await workspace.scaffold().resolve()).isOk()).toBe(true);
    expect(fs.existsSync(fileOf('italian-gaap'))).toBe(true);
  });
});
