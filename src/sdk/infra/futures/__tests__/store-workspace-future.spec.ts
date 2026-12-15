import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';
import { ScaffoldStoreFuture } from '../store-workspace-future';
import { StoreWorkspaceFuture } from '../store-workspace-future';

/**
 * The fluent chain behind `walde store create`:
 * `MakeWaldeWorkspace().store({ name, path }).scaffold().resolve()`. The
 * navigation future refuses a direct resolve; the terminal one writes the
 * file and answers a `Result<void, string>`.
 */

let tempDir: string;

describe('the store scaffold chain', () => {
  beforeEach(() => {
    tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-store-future-'));
  });

  afterEach(() => {
    fs.rmSync(tempDir, { recursive: true, force: true });
  });

  it('store({ name, path }) returns a navigation future that refuses a direct resolve', async () => {
    const store = MakeWaldeWorkspace().store({ name: 'Leads', path: tempDir });

    expect(store).toBeInstanceOf(StoreWorkspaceFuture);
    const direct = await store.resolve();
    expect(direct.isErr()).toBe(true);
    expect(direct.unwrapErr()).toMatch(/\.scaffold\(\)\.resolve\(\)/);
    expect(fs.existsSync(path.join(tempDir, 'dev'))).toBe(false);
  });

  it('scaffold() returns the terminal future, which writes the store file', async () => {
    const scaffold = MakeWaldeWorkspace().store({ name: 'Leads', path: tempDir }).scaffold();

    expect(scaffold).toBeInstanceOf(ScaffoldStoreFuture);
    const result = await scaffold.resolve();
    expect(result.isOk()).toBe(true);
    expect(fs.readFileSync(path.join(tempDir, 'dev/cloud/src/stores/leads.ts'), 'utf8')).toContain('export class LeadsStore extends WaldeStore {}');
  });

  it('the terminal future answers the error side naming the file when it exists', async () => {
    const workspace = MakeWaldeWorkspace();
    await workspace.store({ name: 'LeadsStore', path: tempDir }).scaffold().resolve();

    const result = await workspace.store({ name: 'Leads', path: tempDir }).scaffold().resolve();
    expect(result.isErr()).toBe(true);
    expect(result.unwrapErr()).toContain('dev/cloud/src/stores/leads.ts');
  });
});
