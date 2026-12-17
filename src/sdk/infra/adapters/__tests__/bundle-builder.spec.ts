import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeSystemError } from '@/sdk/domain/errors';
import type { BundleTaskInput } from '@/sdk/domain/ports/out/bundle-builder';
import { BundleBuilder, MAX_BUNDLE_ENTRY_POINTS_PER_BUILD } from '@/sdk/infra/adapters/bundle-builder';

// Every esbuild.build call goes through the real esbuild, counted.
const esbuildBuildCalls = vi.hoisted(() => ({ count: 0 }));
vi.mock('esbuild', async (importOriginal) => {
  const actual = await importOriginal<typeof import('esbuild')>();
  const build = (async (options: Parameters<typeof actual.build>[0]) => {
    esbuildBuildCalls.count += 1;
    return actual.build(options);
  }) as typeof actual.build;
  return { ...actual, build, default: { ...actual, build } };
});

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const TEMP_ROOTS: string[] = [];
const BUILD_TIMEOUT_MS = 60_000;

function scaffoldCloud(files: Record<string, string>): {
  rootDir: string;
  file(rel: string): string;
} {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-bundle-builder-spec-'));
  TEMP_ROOTS.push(rootDir);
  fs.mkdirSync(path.join(rootDir, 'node_modules/@walde.ai'), { recursive: true });
  fs.symlinkSync(SDK_PACKAGE_ROOT, path.join(rootDir, 'node_modules/@walde.ai/sdk'), 'dir');
  fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ name: 'cloud', private: true }), 'utf-8');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
  return {
    rootDir,
    file: (rel: string): string => path.join(rootDir, rel),
  };
}

function kebabToPascal(name: string): string {
  return name.split('-').map((part) => part[0].toUpperCase() + part.slice(1)).join('');
}

function apiSource(name: string, answer = 'ok'): string {
  return [
    "import { WaldeApi } from '@walde.ai/sdk';",
    `export class ${kebabToPascal(name)} extends WaldeApi<undefined, { answer: string }> {`,
    '  readonly inputSchema = { safeParse: (x: unknown) => ({ success: true, data: x as undefined }) };',
    `  async handler() { return { answer: ${JSON.stringify(answer)} }; }`,
    '}',
  ].join('\n');
}

function apiTask(cloud: { file(rel: string): string }, name: string): BundleTaskInput {
  return { name, kind: 'api', filePath: cloud.file(`src/apis/${name}.ts`) };
}

function text(bundle: Uint8Array): string {
  return Buffer.from(bundle).toString('utf8');
}

afterEach(() => {
  while (TEMP_ROOTS.length > 0) {
    const dir = TEMP_ROOTS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

beforeEach(() => {
  esbuildBuildCalls.count = 0;
});

describe('BundleBuilder', () => {
  it('imports every user pool file into each Lambda entry, passes them to createTaskHandler, and changes the bundle hash when a pool changes', async () => {
    const cloud = scaffoldCloud({
      'src/user-pools/users.ts': [
        "import { WaldeUserPool, WaldeUserGroup } from '@walde.ai/sdk';",
        'export class UsersUserPool extends WaldeUserPool {',
        '  static readonly groups = { admin: WaldeUserGroup.group() };',
        '}',
      ].join('\n'),
      'src/apis/get-cart.ts': [
        "import { WaldeApi } from '@walde.ai/sdk';",
        'export class GetCart extends WaldeApi<undefined, { ok: boolean }> {',
        '  readonly inputSchema = { safeParse: (x: unknown) => ({ success: true, data: x as undefined }) };',
        '  async handler() { return { ok: true }; }',
        '}',
      ].join('\n'),
    });

    const builder = new BundleBuilder();
    const first = await builder.build({
      siteId: 'site-1',
      tasks: [{ name: 'get-cart', kind: 'api', filePath: cloud.file('src/apis/get-cart.ts') }],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
    });

    expect(first).toHaveLength(1);
    expect(first[0].name).toBe('get-cart');
    expect(first[0].lambdaName).toBe(`site-1-${createHash('sha256').update('get-cart').digest('hex').slice(0, 8)}`);
    const firstCode = text(first[0].bundle);
    expect(firstCode).toContain('UsersUserPool');
    expect(firstCode).toContain('userPools:');

    // Editing the user pool changes the bundle hash so the Lambda redeploys.
    fs.writeFileSync(
      cloud.file('src/user-pools/users.ts'),
      [
        "import { WaldeUserPool, WaldeUserGroup } from '@walde.ai/sdk';",
        'export class UsersUserPool extends WaldeUserPool {',
        '  static readonly groups = { admin: WaldeUserGroup.group(), editor: WaldeUserGroup.group() };',
        '}',
      ].join('\n'),
      'utf8',
    );
    const second = await builder.build({
      siteId: 'site-1',
      tasks: [{ name: 'get-cart', kind: 'api', filePath: cloud.file('src/apis/get-cart.ts') }],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
    });
    expect(second[0].hash).not.toBe(first[0].hash);
  }, BUILD_TIMEOUT_MS);

  it('answers equal bytes and hashes for the same source from two builders, and names no temporary directory in the output', async () => {
    const cloud = scaffoldCloud({ 'src/apis/get-cart.ts': apiSource('get-cart') });
    const input = { siteId: 'site-1', tasks: [apiTask(cloud, 'get-cart')], userPoolFilePaths: [] };

    const first = await new BundleBuilder().build(input);
    const second = await new BundleBuilder().build(input);

    expect(Buffer.from(second[0].bundle).equals(Buffer.from(first[0].bundle))).toBe(true);
    expect(second[0].hash).toBe(first[0].hash);
    expect(first[0].hash).toBe(`sha256:${createHash('sha256').update(first[0].bundle).digest('hex')}`);

    const code = text(first[0].bundle);
    expect(code).not.toContain(os.tmpdir());
    expect(code).not.toContain(fs.realpathSync(os.tmpdir()));
    // No `walde-task-XXXXXX/` directory, the temporary entry directory
    // builds made before; `walde-task-entry:` and the SDK's own
    // `walde-task-handler` module are not directories.
    expect(code).not.toMatch(/walde-task-[A-Za-z0-9]{6}\//);
    expect(code).not.toContain(path.basename(cloud.rootDir));
    expect(code).toContain('// walde-task-entry:get-cart');
    expect(code).toContain('// src/apis/get-cart.ts');
  }, BUILD_TIMEOUT_MS);

  it('gives a task the same hash built alone and built beside another task', async () => {
    const cloud = scaffoldCloud({
      'src/apis/get-cart.ts': apiSource('get-cart'),
      'src/apis/add-item.ts': apiSource('add-item', 'added'),
    });
    const builder = new BundleBuilder();

    const alone = await builder.build({ siteId: 'site-1', tasks: [apiTask(cloud, 'get-cart')], userPoolFilePaths: [] });
    const together = await builder.build({
      siteId: 'site-1',
      tasks: [apiTask(cloud, 'add-item'), apiTask(cloud, 'get-cart')],
      userPoolFilePaths: [],
    });

    expect(together.map((bundle) => bundle.name)).toEqual(['add-item', 'get-cart']);
    expect(together[1].hash).toBe(alone[0].hash);
    expect(together[0].hash).not.toBe(together[1].hash);
  }, BUILD_TIMEOUT_MS);

  it('builds eleven tasks in two esbuild calls at ten entries per call and in one at eleven, with equal bytes per task', async () => {
    const names = Array.from({ length: 11 }, (_unused, index) => `task-${String.fromCharCode(97 + index)}`);
    const cloud = scaffoldCloud(Object.fromEntries(names.map((name) => [`src/apis/${name}.ts`, apiSource(name, name)])));
    const input = { siteId: 'site-1', tasks: names.map((name) => apiTask(cloud, name)), userPoolFilePaths: [] };

    expect(MAX_BUNDLE_ENTRY_POINTS_PER_BUILD).toBe(10);
    const batched = await new BundleBuilder({ maxEntryPointsPerBuild: 10 }).build(input);
    expect(esbuildBuildCalls.count).toBe(2);

    esbuildBuildCalls.count = 0;
    const single = await new BundleBuilder({ maxEntryPointsPerBuild: 11 }).build(input);
    expect(esbuildBuildCalls.count).toBe(1);

    expect(batched.map((bundle) => bundle.name)).toEqual(names);
    expect(single.map((bundle) => bundle.name)).toEqual(names);
    for (let index = 0; index < names.length; index += 1) {
      expect(Buffer.from(single[index].bundle).equals(Buffer.from(batched[index].bundle))).toBe(true);
      expect(single[index].hash).toBe(batched[index].hash);
    }
  }, BUILD_TIMEOUT_MS);

  it('makes no esbuild call and answers no bundle for an empty task list', async () => {
    const result = await new BundleBuilder().build({ siteId: 'site-1', tasks: [], userPoolFilePaths: [] });
    expect(result).toEqual([]);
    expect(esbuildBuildCalls.count).toBe(0);
  });

  it('refuses a task file that is not a .ts file before any esbuild call', async () => {
    const cloud = scaffoldCloud({
      'src/apis/get-cart.ts': apiSource('get-cart'),
      'src/apis/legacy.js': 'export class Legacy {}',
    });
    const attempt = new BundleBuilder().build({
      siteId: 'site-1',
      tasks: [apiTask(cloud, 'get-cart'), { name: 'legacy', kind: 'api', filePath: cloud.file('src/apis/legacy.js') }],
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(attempt).rejects.toThrow('A task file must be a .ts file');
    expect(esbuildBuildCalls.count).toBe(0);
  });
});
