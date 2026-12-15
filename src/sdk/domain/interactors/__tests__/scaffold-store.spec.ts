import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldStore } from '../workspace/scaffold-store';

/**
 * `walde store create` scaffolds the default store through this interactor:
 * one file under `dev/cloud/src/stores`, the class named after the file with
 * the `Store` suffix, and nothing else — no registry, no dependency manifest.
 */

let tempDir: string;

function storesDir(): string {
  return path.join(tempDir, 'dev/cloud/src/stores');
}

function fileOf(name: string): string {
  return path.join(storesDir(), `${name}.ts`);
}

describe('ScaffoldStore', () => {
  let interactor: ScaffoldStore;

  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-store-'));
    interactor = new ScaffoldStore(new FileSystemScaffoldingRepo());
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('creates the stores directory when it is missing and writes the default store file', async () => {
    const result = await interactor.execute({ name: 'Leads', targetPath: tempDir });

    expect(result.isOk()).toBe(true);
    expect(fs.existsSync(fileOf('leads'))).toBe(true);
    expect(fs.readFileSync(fileOf('leads'), 'utf8')).toBe(
      [
        "import { WaldeStore } from '@walde.ai/sdk';",
        '',
        '// A store keeps termination protection, keys its documents by `id` and accepts',
        '// any document. Override the settings you need:',
        "//   static readonly partitionKey = 'email';",
        '//   static readonly terminationProtection = WaldeStore.TERMINATION_PROTECTION_DISABLED;',
        '//   static readonly schema = WaldeStore.versions(Lead20261205);',
        '// Handlers reach this store through this.cloud().store(LeadsStore) after granting it in readonly permissions, e.g. LeadsStore.grant().read().write().',
        'export class LeadsStore extends WaldeStore {}',
        '',
      ].join('\n'),
    );
  });

  it('derives the class name with the suffix, so Leads and LeadsStore produce the same file', async () => {
    expect((await interactor.execute({ name: 'LeadsStore', targetPath: tempDir })).isOk()).toBe(true);
    const content = fs.readFileSync(fileOf('leads'), 'utf8');
    expect(content).toContain('export class LeadsStore extends WaldeStore {}');
    expect(content).not.toContain('StoreStore');

    // The second form finds the first form's file and refuses to overwrite it.
    const again = await interactor.execute({ name: 'Leads', targetPath: tempDir });
    expect(again.isErr()).toBe(true);
  });

  it('derives the kebab-case file name the way ScaffoldApi derives an API name', async () => {
    expect((await interactor.execute({ name: 'ContactRequests', targetPath: tempDir })).isOk()).toBe(true);
    expect(fs.existsSync(fileOf('contact-requests'))).toBe(true);
    expect(fs.readFileSync(fileOf('contact-requests'), 'utf8')).toContain('export class ContactRequestsStore extends WaldeStore {}');
  });

  it('refuses to overwrite an existing file, naming the file', async () => {
    fs.mkdirSync(storesDir(), { recursive: true });
    fs.writeFileSync(fileOf('leads'), 'export class LeadsStore extends WaldeStore {}\n', 'utf8');

    const result = await interactor.execute({ name: 'Leads', targetPath: tempDir });

    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toContain('dev/cloud/src/stores/leads.ts');
    expect(result.unwrapErr()).toMatch(/already exists/);
    expect(fs.readFileSync(fileOf('leads'), 'utf8')).toBe('export class LeadsStore extends WaldeStore {}\n');
  });

  it('refuses a name that is not a store PascalCase name, before touching the disk', async () => {
    for (const name of ['leads', 'lead_store', 'Store', '', 'Leads Store', '2026Leads', 'A'.repeat(61)]) {
      const result = await interactor.execute({ name, targetPath: tempDir });
      expect(result.isErr(), JSON.stringify(name)).toBe(true);
      expect(result.unwrapErr(), JSON.stringify(name)).toMatch(/--name/);
    }
    expect(fs.existsSync(path.join(tempDir, 'dev'))).toBe(false);
  });

  it('touches no registry and no dependency manifest', async () => {
    fs.writeFileSync(path.join(tempDir, 'walde.json'), JSON.stringify({ projectId: 'p', ui: {} }), 'utf8');

    await interactor.execute({ name: 'Leads', targetPath: tempDir });

    expect(fs.existsSync(path.join(tempDir, 'dev/ui'))).toBe(false);
    expect(fs.existsSync(path.join(tempDir, 'dev/cloud/package.json'))).toBe(false);
    expect(fs.readdirSync(path.join(tempDir, 'dev/cloud/src'))).toEqual(['stores']);
  });
});
