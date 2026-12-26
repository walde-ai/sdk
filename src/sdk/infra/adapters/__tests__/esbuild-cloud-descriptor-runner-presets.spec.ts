import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import { EsbuildCloudDescriptorRunner } from '@/sdk/infra/adapters/esbuild-cloud-descriptor-runner';

// Every run bundles a project and starts a process, which takes several seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const TEMP_ROOTS: string[] = [];

interface ScaffoldedCloudPackage {
  rootDir: string;
  storesDir: string;
  apisDir: string;
  tasksDir: string;
  file(relativePath: string): string;
}

/**
 * A realistic cloud package: a package.json, a `node_modules/@walde.ai/sdk`
 * link to the locally built SDK, and the given source files. The runner
 * resolves the SDK from the package the way a real `dev/cloud` does, and
 * the module identity it shares with the store and task files is what makes
 * `instanceof WaldeStore` and the trigger brand hold inside the bundle.
 */
function scaffoldCloudPackage(files: Record<string, string>): ScaffoldedCloudPackage {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-descriptor-presets-spec-'));
  TEMP_ROOTS.push(rootDir);
  const storesDir = path.join(rootDir, 'src/stores');
  const apisDir = path.join(rootDir, 'src/apis');
  const tasksDir = path.join(rootDir, 'src/tasks');
  fs.mkdirSync(storesDir, { recursive: true });
  fs.mkdirSync(apisDir, { recursive: true });
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'node_modules/@walde.ai'), { recursive: true });
  fs.symlinkSync(SDK_PACKAGE_ROOT, path.join(rootDir, 'node_modules/@walde.ai/sdk'), 'dir');
  fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ name: 'cloud', private: true }), 'utf-8');
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(rootDir, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, content, 'utf-8');
  }
  return {
    rootDir,
    storesDir,
    apisDir,
    tasksDir,
    file: (relativePath: string): string => path.join(rootDir, relativePath),
  };
}

/** A temporary root of its own for one runner: no other runner, in this worker or another, writes to it. */
function createTemporaryRoot(): string {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-descriptor-presets-spec-temp-'));
  TEMP_ROOTS.push(temporaryRoot);
  return temporaryRoot;
}

function runnerWithTimeout(timeoutMs: number): EsbuildCloudDescriptorRunner {
  return new EsbuildCloudDescriptorRunner({
    timeoutMs,
    nodeExecutablePath: process.execPath,
    temporaryRootDirectory: createTemporaryRoot(),
  });
}

const AUTH_PRESET = [
  "import { WaldeAuthPreset } from '@walde.ai/sdk/node';",
  '',
  'export class Auth extends WaldeAuthPreset {}',
  '',
].join('\n');

function poolFile(className: string): string {
  return [
    "import { WaldeUserPool } from '@walde.ai/sdk';",
    '',
    `export class ${className} extends WaldeUserPool {`,
    '  static readonly selfSignUp = true;',
    '}',
    '',
  ].join('\n');
}

afterEach(() => {
  while (TEMP_ROOTS.length > 0) {
    const rootDir = TEMP_ROOTS.pop();
    if (rootDir) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  }
});

describe('EsbuildCloudDescriptorRunner presets', () => {
  it('is tested against a built SDK that exports the preset readers', () => {
    const built = fs.readFileSync(path.join(SDK_PACKAGE_ROOT, 'dist/sdk/index.js'), 'utf-8');
    expect(built, 'The SDK dist is stale: run `npm run build` before this suite').toContain('readPresetModule');
    expect(built).toContain('WaldeAuthPreset');
    expect(built).toContain('claimCloudName');
  });

  it('reads the auth preset as the pool "users" and the API "auth-me"', async () => {
    const cloud = scaffoldCloudPackage({ 'src/presets/auth.ts': AUTH_PRESET });
    const presetFile = cloud.file('src/presets/auth.ts');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
      presetFilePaths: [presetFile],
    });

    expect(output.failures).toEqual([]);
    expect(output.userPools).toHaveLength(1);
    expect(output.userPools[0]).toMatchObject({
      name: 'users',
      selfSignUp: true,
      identityProviders: [
        { kind: 'google', clientIdVariable: 'GOOGLE_CLIENT_ID', clientSecretSecret: 'GOOGLE_CLIENT_SECRET' },
      ],
      oauthCallbackPath: '/auth/callback',
    });
    expect(output.userPoolFiles).toEqual({ users: presetFile });
    expect(output.presetUserPools).toEqual([
      { pool: 'users', preset: 'auth', presetClassName: 'Auth', filePath: presetFile, auth: true, index: 0 },
    ]);
    expect(output.presetApis).toEqual([
      { name: 'auth-me', preset: 'auth', key: 'me', presetClassName: 'Auth', filePath: presetFile },
    ]);
    expect(output.taskFiles).toEqual({ 'auth-me': presetFile });
    const me = output.tasks.find((task) => task.name === 'auth-me');
    expect(me?.kind).toBe('api');
    expect(me?.auth).toEqual({ mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] });

    const descriptor = await new ReadCloudDescriptor(runnerWithTimeout(20_000)).execute({
      taskFilePaths: [],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
      presetFilePaths: [presetFile],
    });
    expect(descriptor.userPools.map((pool) => [pool.name, pool.default])).toEqual([['users', true]]);
    expect(descriptor.presetApis.map((api) => api.name)).toEqual(['auth-me']);
  });

  it('refuses a pool file and a preset that both declare the pool "users", naming both files', async () => {
    const cloud = scaffoldCloudPackage({
      'src/user-pools/users.ts': poolFile('UsersUserPool'),
      'src/presets/auth.ts': AUTH_PRESET,
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
      presetFilePaths: [cloud.file('src/presets/auth.ts')],
    });
    expect(output.failures).toEqual([
      {
        file: cloud.file('src/presets/auth.ts'),
        message: `The files "${cloud.file('src/user-pools/users.ts')}" and "${cloud.file('src/presets/auth.ts')}" both declare the user pool "users"; a user pool name belongs to one file.`,
      },
    ]);
  });

  it('counts a pool the preset hands over from a pool file once, and keeps its file', async () => {
    const cloud = scaffoldCloudPackage({
      'src/user-pools/customers.ts': poolFile('CustomersUserPool'),
      'src/presets/auth.ts': [
        "import { WaldeAuthPreset } from '@walde.ai/sdk/node';",
        "import { CustomersUserPool } from '../user-pools/customers';",
        '',
        'export class Auth extends WaldeAuthPreset {',
        '  static readonly pool = CustomersUserPool;',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [cloud.file('src/user-pools/customers.ts')],
      presetFilePaths: [cloud.file('src/presets/auth.ts')],
    });
    expect(output.failures).toEqual([]);
    expect(output.userPools.map((pool) => pool.name)).toEqual(['customers']);
    expect(output.userPoolFiles).toEqual({ customers: cloud.file('src/user-pools/customers.ts') });
    expect(output.presetUserPools).toEqual([]);
    expect(output.tasks.find((task) => task.name === 'auth-me')?.auth).toMatchObject({ branches: [{ pool: 'customers' }] });
  });

  it('refuses a task file named like a preset API', async () => {
    const cloud = scaffoldCloudPackage({
      'src/presets/auth.ts': AUTH_PRESET,
      'src/tasks/auth-me.ts': [
        "import { WaldeApi } from '@walde.ai/sdk';",
        '',
        'export class AuthMe extends WaldeApi<unknown, unknown> {',
        '  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };',
        '  async handler(): Promise<unknown> {',
        '    return undefined;',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/auth-me.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
      presetFilePaths: [cloud.file('src/presets/auth.ts')],
    });
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].file).toBe(cloud.file('src/presets/auth.ts'));
    expect(output.failures[0].message).toContain('both declare the task "auth-me"');
  });

  it('counts preset pools toward the ten-pool cap', async () => {
    const files: Record<string, string> = { 'src/presets/auth.ts': AUTH_PRESET };
    const poolPaths: string[] = [];
    for (let index = 0; index < 10; index += 1) {
      const name = `pool-${String.fromCharCode(97 + index)}`;
      const className = `Pool${String.fromCharCode(65 + index)}UserPool`;
      files[`src/user-pools/${name}.ts`] = poolFile(className);
    }
    const cloud = scaffoldCloudPackage(files);
    for (let index = 0; index < 10; index += 1) {
      poolPaths.push(cloud.file(`src/user-pools/pool-${String.fromCharCode(97 + index)}.ts`));
    }
    await expect(
      new ReadCloudDescriptor(runnerWithTimeout(30_000)).execute({
        taskFilePaths: [],
        storeFilePaths: [],
        storesDirectoryPath: cloud.storesDir,
        userPoolFilePaths: poolPaths,
        presetFilePaths: [cloud.file('src/presets/auth.ts')],
      }),
    ).rejects.toThrow(/11 user pools|ten|10/);
  });
});
