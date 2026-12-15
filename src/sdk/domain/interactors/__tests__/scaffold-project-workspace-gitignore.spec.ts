import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';

/**
 * The root `.gitignore` `walde init` scaffolds, pinned with the line that
 * keeps the local store data of `walde dev` out of the repository: a
 * workspace without it would commit every local document, and `walde dev`
 * would warn on every start.
 */

let workspaceRoot: string;

describe('ScaffoldProjectWorkspace .gitignore', () => {
  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-project-'));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('ignores node_modules, dist and the local store data, one line each', async () => {
    const result = await new ScaffoldProjectWorkspace(new FileSystemScaffoldingRepo()).execute({ targetPath: workspaceRoot });

    expect(result.isOk()).toBe(true);
    const lines = fs.readFileSync(path.join(workspaceRoot, '.gitignore'), 'utf8').split('\n').map((line) => line.trim()).filter((line) => line.length > 0);
    expect(lines).toEqual(['node_modules/', 'dist/', '.walde/', 'dev/cloud/.env.local']);

    const cloudTsconfig = JSON.parse(fs.readFileSync(path.join(workspaceRoot, 'dev/cloud/tsconfig.json'), 'utf8')) as {
      compilerOptions: { skipLibCheck?: boolean };
    };
    expect(cloudTsconfig.compilerOptions.skipLibCheck).toBe(true);

    const viteConfig = fs.readFileSync(path.join(workspaceRoot, 'dev/ui/vite.config.ts'), 'utf8');
    expect(viteConfig).toContain("'^/_walde':");
    expect(viteConfig).not.toContain("'^/_walde/api':");
  });
});
