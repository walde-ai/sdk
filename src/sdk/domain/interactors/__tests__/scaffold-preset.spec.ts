import * as path from 'path';
import { describe, expect, it } from 'vitest';

import type {
  CloudDescriptorRunInput,
  CloudDescriptorRunOutput,
  ICloudDescriptorRunner,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { WaldeWorkspaceFuture } from '@/sdk/infra/futures/walde-workspace-future';
import { ReadPresetUserPools } from '../workspace/read-preset-user-pools';
import { ScaffoldPreset } from '../workspace/scaffold-preset';

class MemoryScaffoldingRepo implements IScaffoldingRepo {
  public readonly files = new Map<string, string>();

  async writeFile(filePath: string, content: string): Promise<void> {
    this.files.set(path.resolve(filePath), content);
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

const PROJECT = '/project';
const AUTH_FILE = path.resolve(PROJECT, 'dev/cloud/src/presets/auth.ts');

describe('ScaffoldPreset', () => {
  it('writes the one-line auth preset file named after the kind', async () => {
    const repo = new MemoryScaffoldingRepo();
    const result = await new ScaffoldPreset(repo).execute({ kind: 'auth', targetPath: PROJECT });

    expect(result.isOk()).toBe(true);
    expect(result.unwrap()).toEqual({
      fileName: 'dev/cloud/src/presets/auth.ts',
      presetName: 'auth',
      kind: 'auth',
      className: 'Auth',
      userPools: ['users'],
      googlePools: [{ pool: 'users', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' }],
    });
    expect(repo.files.get(AUTH_FILE)).toBe(
      "import { WaldeAuthPreset } from '@walde.ai/sdk/node';\n\nexport class Auth extends WaldeAuthPreset {}\n",
    );
  });

  it('names the file and the class after --name', async () => {
    const repo = new MemoryScaffoldingRepo();
    const result = await new ScaffoldPreset(repo).execute({ kind: 'auth', name: 'members-auth', targetPath: PROJECT });
    expect(result.unwrap().fileName).toBe('dev/cloud/src/presets/members-auth.ts');
    expect(repo.files.get(path.resolve(PROJECT, 'dev/cloud/src/presets/members-auth.ts'))).toContain(
      'export class MembersAuth extends WaldeAuthPreset {}',
    );
  });

  it('refuses an unknown kind, an existing file, and a name that breaks the rule', async () => {
    const repo = new MemoryScaffoldingRepo();
    const scaffold = new ScaffoldPreset(repo);
    expect((await scaffold.execute({ kind: 'billing', targetPath: PROJECT })).unwrapErr()).toBe(
      'Unknown preset "billing". Available presets: auth.',
    );
    await scaffold.execute({ kind: 'auth', targetPath: PROJECT });
    expect((await scaffold.execute({ kind: 'auth', targetPath: PROJECT })).unwrapErr()).toBe(
      'dev/cloud/src/presets/auth.ts already exists.',
    );
    expect((await scaffold.execute({ kind: 'auth', name: 'Auth', targetPath: PROJECT })).isErr()).toBe(true);
    expect((await scaffold.execute({ kind: 'auth', name: 'auth-2fa', targetPath: PROJECT })).isErr()).toBe(true);
  });

  it('backs MakeWaldeWorkspace().preset({ kind, name }).scaffold()', async () => {
    const repo = new MemoryScaffoldingRepo();
    const result = await new WaldeWorkspaceFuture(repo).preset({ kind: 'auth', path: PROJECT }).scaffold().resolve();
    expect(result.isOk()).toBe(true);
    expect(repo.files.has(AUTH_FILE)).toBe(true);
  });
});

class FixedRunner implements ICloudDescriptorRunner {
  public readonly inputs: CloudDescriptorRunInput[] = [];

  constructor(private readonly output: CloudDescriptorRunOutput) {}

  async run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput> {
    this.inputs.push(input);
    return this.output;
  }
}

describe('ReadPresetUserPools', () => {
  const policy = {
    minimumLength: 8,
    requireUppercase: true,
    requireLowercase: true,
    requireNumbers: true,
    requireSymbols: false,
  };

  it('reads the preset file alone and answers the pools it contributes', async () => {
    const repo = new MemoryScaffoldingRepo();
    repo.files.set(AUTH_FILE, 'export class Auth {}');
    const runner = new FixedRunner({
      stores: [],
      userPools: [
        {
          name: 'users',
          declaredDefault: false,
          selfSignUp: true,
          groups: [],
          attributes: [],
          passwordPolicy: policy,
          mfa: 'off',
          terminationProtection: true,
          identityProviders: [{ kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' }],
          oauthCallbackPath: '/auth/callback',
        },
      ],
      tasks: [],
      taskFiles: {},
      userPoolFiles: { users: AUTH_FILE },
      presetUserPools: [{ pool: 'users', preset: 'auth', presetClassName: 'Auth', filePath: AUTH_FILE, auth: true, index: 0 }],
      failures: [],
    });
    const result = await new ReadPresetUserPools(repo, runner).execute({ name: 'auth', targetPath: PROJECT });
    expect(result.unwrap()).toEqual([
      { name: 'users', google: { clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' } },
    ]);
    expect(runner.inputs[0].presetFilePaths).toEqual([AUTH_FILE]);
    expect(runner.inputs[0].userPoolFilePaths).toEqual([]);
  });

  it('refuses a preset with no file', async () => {
    const result = await new ReadPresetUserPools(
      new MemoryScaffoldingRepo(),
      new FixedRunner({ stores: [], userPools: [], tasks: [], taskFiles: {}, userPoolFiles: {}, failures: [] }),
    ).execute({ name: 'auth', targetPath: PROJECT });
    expect(result.unwrapErr().message).toBe('No preset "auth" in dev/cloud/src/presets.');
  });
});
