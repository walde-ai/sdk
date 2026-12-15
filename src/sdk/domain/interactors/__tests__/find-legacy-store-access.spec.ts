import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';
import { FindLegacyStoreAccess } from '../workspace/find-legacy-store-access';

let workspace: string;

function write(relativePath: string, content: string): void {
  const absolutePath = path.join(workspace, relativePath);
  fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
  fs.writeFileSync(absolutePath, content, 'utf8');
}

describe('FindLegacyStoreAccess', () => {
  let interactor: FindLegacyStoreAccess;

  beforeEach(() => {
    workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-legacy-scan-'));
    interactor = new FindLegacyStoreAccess(new FileSystemScaffoldingRepo());
  });

  afterEach(() => {
    fs.rmSync(workspace, { recursive: true, force: true });
  });

  it('returns an empty list when dev/cloud/src does not exist', async () => {
    const result = await interactor.execute({ targetPath: workspace });
    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual([]);
  });

  it('rule 1: a static readonly read or write in a store file names the line to delete', async () => {
    write('dev/cloud/src/stores/leads.ts', [
      "import { WaldeStore } from '@walde.ai/sdk';",
      '',
      'export class LeadsStore extends WaldeStore {',
      "  static readonly partitionKey = 'email';",
      '  static readonly read = WaldeStore.RESTRICTED;',
      '  static readonly write = WaldeStore.OPEN;',
      '}',
      '',
    ].join('\n'));

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([
      {
        filePath: 'dev/cloud/src/stores/leads.ts',
        line: 5,
        instruction: 'delete this line: a store no longer has read or write settings; each handler grants its access in readonly permissions',
      },
      {
        filePath: 'dev/cloud/src/stores/leads.ts',
        line: 6,
        instruction: 'delete this line: a store no longer has read or write settings; each handler grants its access in readonly permissions',
      },
    ]);
  });

  it('rule 1 ignores a commented-out setting and a non-store file', async () => {
    write('dev/cloud/src/stores/leads.ts', [
      "import { WaldeStore } from '@walde.ai/sdk';",
      '// static readonly read = WaldeStore.RESTRICTED;',
      'export class LeadsStore extends WaldeStore {',
      "  static readonly partitionKey = 'id'; // static readonly write = WaldeStore.OPEN",
      '}',
      '',
    ].join('\n'));
    write('dev/cloud/src/domain/read-model.ts', 'export class Thing { static readonly read = 1; }\n');

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([]);
  });

  it('rule 2: a readonly stores member is replaced with the exact permissions line, spanning a multi-line array', async () => {
    write('dev/cloud/src/apis/lead-form.ts', [
      "import { UseStore } from '@walde.ai/sdk';",
      '',
      'export class LeadForm {',
      '  readonly stores = [',
      '    UseStore(LeadsStore, UseStore.READ_WRITE),',
      '    UseStore(NotesStore, UseStore.READ),',
      '  ];',
      '',
      '  async handler() {}',
      '}',
      '',
    ].join('\n'));

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([
      {
        filePath: 'dev/cloud/src/apis/lead-form.ts',
        line: 1,
        instruction: 'remove UseStore from this import',
      },
      {
        filePath: 'dev/cloud/src/apis/lead-form.ts',
        line: 4,
        instruction: 'replace the stores member with: readonly permissions = [LeadsStore.grant().read().write(), NotesStore.grant().read()];',
      },
    ]);
  });

  it('rule 2 also covers a task file of the canonical tasks directory', async () => {
    write('dev/cloud/src/tasks/digest.ts', [
      'export class Digest {',
      '  readonly stores = [UseStore(LeadsStore, UseStore.READ)];',
      '}',
      '',
    ].join('\n'));

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([
      {
        filePath: 'dev/cloud/src/tasks/digest.ts',
        line: 2,
        instruction: 'replace the stores member with: readonly permissions = [LeadsStore.grant().read()];',
      },
    ]);
  });

  it('rule 2 falls back to the generic rewrite when the array holds anything else', async () => {
    write('dev/cloud/src/apis/lead-form.ts', [
      'export class LeadForm {',
      '  readonly stores = [makeDeclaration(), ...shared];',
      '',
      '  async handler() {}',
      '}',
      '',
    ].join('\n'));

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([
      {
        filePath: 'dev/cloud/src/apis/lead-form.ts',
        line: 2,
        instruction: 'rewrite each UseStore(<Store>, UseStore.<ACCESS>) entry as <Store>.grant() with .read(), .write() or both, in readonly permissions',
      },
    ]);
  });

  it('rule 3: MakeWaldeCloud().store( in any file under dev/cloud/src', async () => {
    write('dev/cloud/src/helpers/leads.ts', [
      "import { MakeWaldeCloud } from '@walde.ai/sdk/node';",
      '',
      'export function save() {',
      '  return MakeWaldeCloud().store(LeadsStore).put({ id: 1 });',
      '}',
      '',
    ].join('\n'));

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([
      {
        filePath: 'dev/cloud/src/helpers/leads.ts',
        line: 4,
        instruction: 'use this.cloud().store(...) inside the handler and grant the store in readonly permissions; a helper takes the client as a WaldeCloud parameter',
      },
    ]);
  });

  it('rule 4: a UseStore import, single-line and multi-line', async () => {
    write('dev/cloud/src/apis/a.ts', "import { UseStore } from '@walde.ai/sdk';\n");
    write('dev/cloud/src/apis/b.ts', [
      "import {",
      '  WaldeApi,',
      '  UseStore,',
      '} from "@walde.ai/sdk";',
      '',
    ].join('\n'));
    write('dev/cloud/src/apis/c.ts', "import type { UseStore } from '@walde.ai/sdk';\n");
    write('dev/cloud/src/apis/d.ts', "import { WaldeApi } from '@walde.ai/sdk';\n");

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap()).toEqual([
      { filePath: 'dev/cloud/src/apis/a.ts', line: 1, instruction: 'remove UseStore from this import' },
      { filePath: 'dev/cloud/src/apis/b.ts', line: 3, instruction: 'remove UseStore from this import' },
      { filePath: 'dev/cloud/src/apis/c.ts', line: 1, instruction: 'remove UseStore from this import' },
    ]);
  });

  it('sorts findings by file path and scans nested directories, ignoring non-TypeScript files', async () => {
    write('dev/cloud/src/apis/zz.ts', 'const x = MakeWaldeCloud().store(A);\n');
    write('dev/cloud/src/apis/deep/aa.ts', "import { UseStore } from '@walde.ai/sdk';\n");
    write('dev/cloud/src/notes.txt', 'MakeWaldeCloud().store(X)\n');

    const result = await interactor.execute({ targetPath: workspace });
    expect(result.unwrap().map((finding) => finding.filePath)).toEqual([
      'dev/cloud/src/apis/deep/aa.ts',
      'dev/cloud/src/apis/zz.ts',
    ]);
  });

  it('wires through MakeWaldeWorkspace().cloud({ path }).legacyAccess() and refuses direct resolve on CloudWorkspaceFuture', async () => {
    write('dev/cloud/src/stores/leads.ts', 'export class LeadsStore extends WaldeStore {\n  static readonly read = WaldeStore.OPEN;\n}\n');

    const direct = await MakeWaldeWorkspace().cloud({ path: workspace }).resolve();
    expect(direct.isErr()).toBe(true);
    expect(direct.unwrapErr()).toContain('legacyAccess()');

    const scanned = await MakeWaldeWorkspace().cloud({ path: workspace }).legacyAccess().resolve();
    expect(scanned.isOk()).toBe(true);
    expect(scanned.unwrap()).toHaveLength(1);
    expect(scanned.unwrap()[0].filePath).toBe('dev/cloud/src/stores/leads.ts');
    expect(scanned.unwrap()[0].line).toBe(2);
  });
});
