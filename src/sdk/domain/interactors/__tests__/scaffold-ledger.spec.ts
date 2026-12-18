import { describe, expect, it } from 'vitest';

import { ScaffoldLedger, buildLedgerFileContent } from '../workspace/scaffold-ledger';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

function memoryRepo(existing: string[] = []): IScaffoldingRepo & { files: Map<string, string> } {
  const files = new Map<string, string>(existing.map((file) => [file, '']));
  return {
    files,
    fileExists: async (filePath: string) => files.has(filePath),
    createDirectory: async () => undefined,
    writeFile: async (filePath: string, content: string) => {
      files.set(filePath, content);
    },
  } as unknown as IScaffoldingRepo & { files: Map<string, string> };
}

describe('ScaffoldLedger', () => {
  it('writes the ledger file naming its chart class', async () => {
    const repo = memoryRepo(['/project/dev/cloud/src/charts/italian-gaap.ts']);
    const result = await new ScaffoldLedger(repo).execute({ name: 'us-books', chart: 'italian-gaap', targetPath: '/project' });
    expect(result.isOk()).toBe(true);
    expect(repo.files.get('/project/dev/cloud/src/ledgers/us-books.ts')).toBe([
      "import { WaldeLedger } from '@walde.ai/sdk';",
      "import { ItalianGaap } from '../charts/italian-gaap';",
      '',
      'export class UsBooks extends WaldeLedger {',
      '  static readonly chart = ItalianGaap;',
      '}',
      '',
    ].join('\n'));
    expect(buildLedgerFileContent('Books', 'us-gaap')).toContain('static readonly chart = UsGaap;');
  });

  it('refuses a bad ledger name or chart name', async () => {
    const repo = memoryRepo();
    expect((await new ScaffoldLedger(repo).execute({ name: 'Books', chart: 'italian-gaap', targetPath: '/project' })).unwrapErr()).toMatch(/ledger's name/);
    expect((await new ScaffoldLedger(repo).execute({ name: 'books', chart: '', targetPath: '/project' })).unwrapErr()).toMatch(/--chart/);
  });

  it('refuses an existing ledger file', async () => {
    const repo = memoryRepo(['/project/dev/cloud/src/charts/italian-gaap.ts', '/project/dev/cloud/src/ledgers/books.ts']);
    const result = await new ScaffoldLedger(repo).execute({ name: 'books', chart: 'italian-gaap', targetPath: '/project' });
    expect(result.unwrapErr()).toBe('A ledger file already exists at dev/cloud/src/ledgers/books.ts; choose another name or edit the existing ledger.');
  });

  it('refuses a chart whose file does not exist', async () => {
    const repo = memoryRepo();
    const result = await new ScaffoldLedger(repo).execute({ name: 'books', chart: 'italian-gaap', targetPath: '/project' });
    expect(result.unwrapErr()).toMatch(/No chart "italian-gaap" in this project: dev\/cloud\/src\/charts\/italian-gaap\.ts does not exist/);
    expect(repo.files.size).toBe(0);
  });
});
