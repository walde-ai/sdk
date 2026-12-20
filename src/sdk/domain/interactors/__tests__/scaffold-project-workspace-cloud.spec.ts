import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { WALDE_SDK_VERSION } from '@/sdk/version';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';

let workspaceRoot: string;

/**
 * Tasks run on the Node.js 22 Lambda runtime, so a task may import
 * `node:crypto` or `node:fs`. The cloud package `walde init` writes must
 * carry the matching type declarations, or the push's type-check refuses
 * the import with TS2307.
 */
describe('ScaffoldProjectWorkspace cloud package', () => {
  beforeEach(() => {
    workspaceRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-cloud-'));
  });

  afterEach(() => {
    fs.rmSync(workspaceRoot, { recursive: true, force: true });
  });

  it('declares @types/node for the Node.js 22 runtime and lets the compiler pick it up', async () => {
    const result = await new ScaffoldProjectWorkspace(new FileSystemScaffoldingRepo()).execute({
      targetPath: workspaceRoot,
    });
    expect(result.isOk()).toBe(true);

    const pkg = JSON.parse(
      fs.readFileSync(path.join(workspaceRoot, 'dev/cloud/package.json'), 'utf8'),
    ) as { dependencies: Record<string, string>; devDependencies: Record<string, string> };
    expect(pkg.devDependencies['@types/node']).toBe('^22');
    // Present before the first task, so `walde task create` never edits the
    // dependencies `walde init` installed and locked.
    expect(pkg.dependencies['zod']).toBe('^4');
    expect(pkg.devDependencies['typescript']).toBeDefined();

    // No `types` array: TypeScript includes every installed @types package,
    // @types/node among them. A `types` list would have to name it.
    const tsconfig = JSON.parse(
      fs.readFileSync(path.join(workspaceRoot, 'dev/cloud/tsconfig.json'), 'utf8'),
    ) as { compilerOptions: { types?: string[] } };
    const types = tsconfig.compilerOptions.types;
    expect(types === undefined || types.includes('node')).toBe(true);
  });

  it('pins @walde.ai/sdk at the version of the SDK that writes it, never latest', async () => {
    const result = await new ScaffoldProjectWorkspace(new FileSystemScaffoldingRepo()).execute({
      targetPath: workspaceRoot,
    });
    expect(result.isOk()).toBe(true);

    const cloud = fs.readFileSync(path.join(workspaceRoot, 'dev/cloud/package.json'), 'utf8');
    const ui = fs.readFileSync(path.join(workspaceRoot, 'dev/ui/package.json'), 'utf8');
    expect((JSON.parse(cloud) as { dependencies: Record<string, string> }).dependencies['@walde.ai/sdk']).toBe(WALDE_SDK_VERSION);
    expect(cloud).not.toContain('latest');
    expect(ui).not.toContain('latest');
  });
});
