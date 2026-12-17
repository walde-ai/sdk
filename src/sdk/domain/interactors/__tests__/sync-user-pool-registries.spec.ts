import * as path from 'path';
import { describe, expect, it } from 'vitest';

import type {
  CloudDescriptorRunInput,
  CloudDescriptorRunOutput,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { WaldeWorkspaceFuture } from '@/sdk/infra/futures/walde-workspace-future';
import {
  CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH,
  UI_API_REGISTRY_RELATIVE_PATH,
} from '../workspace/render-user-pool-registries';
import { SyncUserPoolRegistries } from '../workspace/sync-user-pool-registries';

class MemoryScaffoldingRepo implements IScaffoldingRepo {
  public readonly files = new Map<string, string>();
  public readonly writeCounts = new Map<string, number>();

  async writeFile(filePath: string, content: string): Promise<void> {
    const key = path.resolve(filePath);
    this.files.set(key, content);
    this.writeCounts.set(key, (this.writeCounts.get(key) ?? 0) + 1);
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

  async createDirectory(_dirPath: string): Promise<void> {}

  async listFiles(directoryPath: string): Promise<string[]> {
    const prefix = `${path.resolve(directoryPath)}${path.sep}`;
    return [...this.files.keys()].filter((key) => key.startsWith(prefix)).sort();
  }
}

const DEFAULT_POLICY = {
  minimumLength: 8,
  requireUppercase: true,
  requireLowercase: true,
  requireNumbers: true,
  requireSymbols: false,
};

describe('SyncUserPoolRegistries', () => {
  const root = '/project';

  it('evaluates pools, writes both registries, and skips writes on a second unchanged sync', async () => {
    const repo = new MemoryScaffoldingRepo();
    await repo.writeFile(path.join(root, 'dev/cloud/src/user-pools/users.ts'), '// users');
    const runner: ICloudDescriptorRunner = {
      async run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput> {
        expect(input.taskFilePaths).toEqual([]);
        expect(input.storeFilePaths).toEqual([]);
        expect(input.userPoolFilePaths).toEqual([path.join(root, 'dev/cloud/src/user-pools/users.ts')]);
        return {
          stores: [],
          tasks: [],
          taskFiles: {},
          userPools: [
            {
              name: 'users',
              declaredDefault: false,
              selfSignUp: true,
              groups: [{ name: 'admin', terminationProtection: true }],
              attributes: [{ name: 'plan', type: 'string', required: false }],
              passwordPolicy: DEFAULT_POLICY,
              mfa: 'off',
              terminationProtection: true,
            },
          ],
          userPoolFiles: { users: path.join(root, 'dev/cloud/src/user-pools/users.ts') },
          failures: [],
        };
      },
    };

    const interactor = new SyncUserPoolRegistries(repo, runner);
    const first = await interactor.execute({ targetPath: root, writeRegistries: true });
    expect(first.isOk()).toBe(true);
    expect(first.unwrap()[0].default).toBe(true);

    const cloudPath = path.resolve(path.join(root, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH));
    const uiPath = path.resolve(path.join(root, UI_API_REGISTRY_RELATIVE_PATH));
    expect(repo.writeCounts.get(cloudPath)).toBe(1);
    expect(repo.writeCounts.get(uiPath)).toBe(2); // 1 from EnsureApiRegistry + 1 merge

    // Second run changes nothing so writes nothing.
    const second = await interactor.execute({ targetPath: root, writeRegistries: true });
    expect(second.isOk()).toBe(true);
    expect(repo.writeCounts.get(cloudPath)).toBe(1);
    expect(repo.writeCounts.get(uiPath)).toBe(2);
  });

  it('list() evaluates without writing registries and fails on ambiguous default', async () => {
    const repo = new MemoryScaffoldingRepo();
    await repo.writeFile(path.join(root, 'dev/cloud/src/user-pools/a.ts'), '// a');
    await repo.writeFile(path.join(root, 'dev/cloud/src/user-pools/b.ts'), '// b');
    const runner: ICloudDescriptorRunner = {
      async run(): Promise<CloudDescriptorRunOutput> {
        return {
          stores: [],
          tasks: [],
          taskFiles: {},
          userPools: [
            {
              name: 'a',
              declaredDefault: false,
              selfSignUp: false,
              groups: [],
              attributes: [],
              passwordPolicy: DEFAULT_POLICY,
              mfa: 'off',
              terminationProtection: true,
            },
            {
              name: 'b',
              declaredDefault: false,
              selfSignUp: false,
              groups: [],
              attributes: [],
              passwordPolicy: DEFAULT_POLICY,
              mfa: 'off',
              terminationProtection: true,
            },
          ],
          userPoolFiles: {
            a: path.join(root, 'dev/cloud/src/user-pools/a.ts'),
            b: path.join(root, 'dev/cloud/src/user-pools/b.ts'),
          },
          failures: [],
        };
      },
    };

    const workspace = new WaldeWorkspaceFuture(repo, runner);
    const navDirect = await workspace.userPools({ path: root }).resolve();
    expect(navDirect.isErr()).toBe(true);

    const listed = await workspace.userPools({ path: root }).list().resolve();
    expect(listed.isErr()).toBe(true);
    expect(listed.unwrapErr().message).toContain('a.ts');
    expect(listed.unwrapErr().message).toContain('b.ts');
    expect(await repo.fileExists(path.join(root, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH))).toBe(false);
  });
});

describe('SyncUserPoolRegistries with presets', () => {
  const root = '/project';

  it('reads the preset files and writes their pools and APIs into the registries', async () => {
    const repo = new MemoryScaffoldingRepo();
    const presetFile = path.join(root, 'dev/cloud/src/presets/auth.ts');
    await repo.writeFile(presetFile, '// auth');
    const inputs: CloudDescriptorRunInput[] = [];
    const runner: ICloudDescriptorRunner = {
      async run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput> {
        inputs.push(input);
        return {
          stores: [],
          tasks: [],
          taskFiles: { 'auth-me': presetFile },
          userPools: [
            {
              name: 'users',
              declaredDefault: false,
              selfSignUp: true,
              groups: [],
              attributes: [],
              passwordPolicy: DEFAULT_POLICY,
              mfa: 'off',
              terminationProtection: true,
              identityProviders: [],
              oauthCallbackPath: '/auth/callback',
            },
          ],
          userPoolFiles: { users: presetFile },
          presetApis: [{ name: 'auth-me', preset: 'auth', key: 'me', presetClassName: 'Auth', filePath: presetFile }],
          presetUserPools: [{ pool: 'users', preset: 'auth', presetClassName: 'Auth', filePath: presetFile, auth: true, index: 0 }],
          failures: [],
        };
      },
    };

    const result = await new SyncUserPoolRegistries(repo, runner).execute({ targetPath: root, writeRegistries: true });
    expect(result.isOk()).toBe(true);
    expect(inputs[0].userPoolFilePaths).toEqual([]);
    expect(inputs[0].presetFilePaths).toEqual([presetFile]);

    const cloud = await repo.readFile(path.join(root, CLOUD_USER_POOL_REGISTRY_RELATIVE_PATH));
    expect(cloud).toContain("import type { Auth as AuthPreset } from './presets/auth';");
    expect(cloud).toContain('users: WaldeAuthPresetUserPool<typeof AuthPreset>;');
    const ui = await repo.readFile(path.join(root, UI_API_REGISTRY_RELATIVE_PATH));
    expect(ui).toContain("'auth-me': WaldePresetApi<typeof AuthPresetApis, 'me'>;");
  });
});
