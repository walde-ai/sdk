import * as path from 'path';
import { describe, expect, it } from 'vitest';

import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { WaldeWorkspaceFuture } from '@/sdk/infra/futures/walde-workspace-future';
import {
  CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH,
  UI_API_REGISTRY_RELATIVE_PATH,
} from '../workspace/render-user-pool-registries';
import { ScaffoldUserPool } from '../workspace/scaffold-user-pool';

class MemoryScaffoldingRepo implements IScaffoldingRepo {
  public readonly files = new Map<string, string>();
  public readonly writes: string[] = [];

  async writeFile(filePath: string, content: string): Promise<void> {
    this.files.set(path.resolve(filePath), content);
    this.writes.push(path.resolve(filePath));
  }

  async readFile(filePath: string): Promise<string> {
    const content = this.files.get(path.resolve(filePath));
    if (content === undefined) {
      throw new Error(`Missing file ${filePath}`);
    }
    return content;
  }

  async fileExists(filePath: string): Promise<boolean> {
    return this.files.has(path.resolve(filePath));
  }

  async createDirectory(_dirPath: string): Promise<void> {
    // no-op for in-memory repo
  }

  async listFiles(directoryPath: string): Promise<string[]> {
    const prefix = `${path.resolve(directoryPath)}${path.sep}`;
    return [...this.files.keys()]
      .filter((key) => key.startsWith(prefix))
      .sort();
  }
}

describe('ScaffoldUserPool', () => {
  const projectRoot = '/project';

  it('scaffolds the first user pool (accepting with or without UserPool suffix) and writes both registries', async () => {
    const repo = new MemoryScaffoldingRepo();
    const result = await new ScaffoldUserPool(repo).execute({
      name: 'Users',
      targetPath: projectRoot,
      default: false,
    });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({
      fileName: 'dev/cloud/src/user-pools/users.ts',
      className: 'UsersUserPool',
      otherPoolFiles: [],
      defaultPoolFiles: [],
      registriesWritten: true,
    });

    const poolContent = await repo.readFile(path.join(projectRoot, 'dev/cloud/src/user-pools/users.ts'));
    expect(poolContent).toContain('export class UsersUserPool extends WaldeUserPool {}');
    expect(poolContent).not.toContain('static readonly default = true;\n}');

    const cloudReg = await repo.readFile(path.join(projectRoot, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH));
    expect(cloudReg).toContain('default: typeof UsersUserPool;');

    const uiReg = await repo.readFile(path.join(projectRoot, UI_API_REGISTRY_RELATIVE_PATH));
    expect(uiReg).toContain('interface WaldeApiRegistry {}');
    expect(uiReg).toContain('default: typeof UsersUserPool;');
  });

  it('scaffolds a second pool preserving existing default unless --default is passed, never touching the first file', async () => {
    const repo = new MemoryScaffoldingRepo();
    const interactor = new ScaffoldUserPool(repo);
    await interactor.execute({ name: 'UsersUserPool', targetPath: projectRoot, default: false });
    const firstPoolBefore = await repo.readFile(path.join(projectRoot, 'dev/cloud/src/user-pools/users.ts'));

    const second = await interactor.execute({
      name: 'SupportAgents',
      targetPath: projectRoot,
      default: false,
    });
    expect(second.isOk()).toBe(true);
    expect(second.unwrap()).toEqual({
      fileName: 'dev/cloud/src/user-pools/support-agents.ts',
      className: 'SupportAgentsUserPool',
      otherPoolFiles: ['dev/cloud/src/user-pools/users.ts'],
      defaultPoolFiles: [],
      registriesWritten: true,
    });
    expect(await repo.readFile(path.join(projectRoot, 'dev/cloud/src/user-pools/users.ts'))).toBe(
      firstPoolBefore,
    );
    const cloudReg = await repo.readFile(path.join(projectRoot, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH));
    expect(cloudReg).toContain('default: typeof UsersUserPool;');
    expect(cloudReg).toContain("'support-agents': typeof SupportAgentsUserPool;");

    const third = await interactor.execute({
      name: 'Staff',
      targetPath: projectRoot,
      default: true,
    });
    expect(third.isOk()).toBe(true);
    expect(third.unwrap().otherPoolFiles).toEqual([
      'dev/cloud/src/user-pools/support-agents.ts',
      'dev/cloud/src/user-pools/users.ts',
    ]);
    const staffContent = await repo.readFile(path.join(projectRoot, 'dev/cloud/src/user-pools/staff.ts'));
    expect(staffContent).toContain('static readonly default = true;');
    const cloudRegAfter = await repo.readFile(path.join(projectRoot, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH));
    expect(cloudRegAfter).toContain('default: typeof StaffUserPool;');
  });

  it('reports which other pool files declare the default, ignoring the commented hint of the scaffold header', async () => {
    const repo = new MemoryScaffoldingRepo();
    const interactor = new ScaffoldUserPool(repo);
    await interactor.execute({ name: 'Members', targetPath: projectRoot, default: true });

    const staff = await interactor.execute({ name: 'Staff', targetPath: projectRoot, default: false });
    expect(staff.unwrap().defaultPoolFiles).toEqual(['dev/cloud/src/user-pools/members.ts']);

    // staff.ts carries only the commented `// static readonly default = true;` hint.
    const extra = await interactor.execute({ name: 'Extra', targetPath: projectRoot, default: true });
    expect(extra.unwrap().otherPoolFiles).toEqual([
      'dev/cloud/src/user-pools/members.ts',
      'dev/cloud/src/user-pools/staff.ts',
    ]);
    expect(extra.unwrap().defaultPoolFiles).toEqual(['dev/cloud/src/user-pools/members.ts']);
  });

  it('leaves both registries to the sync when the project has presets, whose pools only the sync can read', async () => {
    const repo = new MemoryScaffoldingRepo();
    await repo.writeFile(
      path.join(projectRoot, 'dev/cloud/src/presets/auth.ts'),
      "export class Auth extends WaldeAuthPreset {}\n",
    );
    const result = await new ScaffoldUserPool(repo).execute({
      name: 'Members',
      targetPath: projectRoot,
      default: false,
    });

    expect(result.unwrap().registriesWritten).toBe(false);
    expect(await repo.fileExists(path.join(projectRoot, 'dev/cloud/src/user-pools/members.ts'))).toBe(true);
    expect(await repo.fileExists(path.join(projectRoot, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH))).toBe(false);
    expect(await repo.fileExists(path.join(projectRoot, UI_API_REGISTRY_RELATIVE_PATH))).toBe(false);
  });

  it('refuses an existing file and invalid names', async () => {
    const repo = new MemoryScaffoldingRepo();
    const interactor = new ScaffoldUserPool(repo);
    await interactor.execute({ name: 'Users', targetPath: projectRoot, default: false });

    const duplicate = await interactor.execute({ name: 'UsersUserPool', targetPath: projectRoot, default: false });
    expect(duplicate.isErr()).toBe(true);
    expect(duplicate.unwrapErr()).toContain('already exists');

    const badName = await interactor.execute({ name: 'users', targetPath: projectRoot, default: false });
    expect(badName.isErr()).toBe(true);
    expect(badName.unwrapErr()).toContain('PascalCase');

    const suffixOnly = await interactor.execute({ name: 'UserPool', targetPath: projectRoot, default: false });
    expect(suffixOnly.isErr()).toBe(true);
  });

  it('wires WaldeWorkspaceFuture.userPool as a navigation future refusing direct resolve()', async () => {
    const repo = new MemoryScaffoldingRepo();
    const workspace = new WaldeWorkspaceFuture(repo);
    const nav = workspace.userPool({ name: 'Users', path: projectRoot, default: false });
    const direct = await nav.resolve();
    expect(direct.isErr()).toBe(true);

    const scaffolded = await nav.scaffold().resolve();
    expect(scaffolded.isOk()).toBe(true);
    expect(scaffolded.unwrap().className).toBe('UsersUserPool');
  });
});
