import { createHash } from 'crypto';
import * as fs from 'fs';
import { createRequire } from 'module';
import * as os from 'os';
import * as path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { feedChannelPath, feedGenerationAt } from '@/sdk/domain/entities/feed-address';
import { WaldeSystemError } from '@/sdk/domain/errors';
import type { BundleTaskInput } from '@/sdk/domain/ports/out/bundle-builder';
import { BundleBuilder, SHARED_BUNDLE_MAX_BYTES, MAX_BUNDLE_ENTRY_POINTS_PER_BUILD } from '@/sdk/infra/adapters/bundle-builder';

// Every esbuild.build call goes through the real esbuild, counted.
const esbuildBuildCalls = vi.hoisted(() => ({ count: 0, withoutMetafile: false, outputsInMemory: 0, lastOutdir: undefined as string | undefined, lastOutput: undefined as Uint8Array | undefined }));
vi.mock('esbuild', async (importOriginal) => {
  const actual = await importOriginal<typeof import('esbuild')>();
  const build = (async (options: Parameters<typeof actual.build>[0]) => {
    esbuildBuildCalls.count += 1;
    const result = await actual.build(esbuildBuildCalls.withoutMetafile ? { ...options, metafile: false } : options);
    if (options.outdir !== undefined) {
      esbuildBuildCalls.outputsInMemory += result.outputFiles?.length ?? 0;
      esbuildBuildCalls.lastOutdir = options.outdir;
    }
    if (esbuildBuildCalls.withoutMetafile) {
      esbuildBuildCalls.lastOutput = fs.readFileSync(path.join(options.outdir!, 'get-plan.js'));
    }
    return result;
  }) as typeof actual.build;
  return { ...actual, build, default: { ...actual, build } };
});

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const TEMP_ROOTS: string[] = [];
const BUILD_TIMEOUT_MS = 60_000;

const BUILDERS: BundleBuilder[] = [];

/** A builder whose finished bundles the end of the test removes. */
function bundleBuilder(params?: ConstructorParameters<typeof BundleBuilder>[0]): BundleBuilder {
  const builder = new BundleBuilder(params);
  BUILDERS.push(builder);
  return builder;
}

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

const CONNECTOR = [
  "import { WaldeConnector } from '@walde.ai/sdk';",
  "import { z } from 'zod';",
  'const schemas = { inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ answer: z.string() }) };',
  'export class Stripe extends WaldeConnector {',
  '  readonly tools = {',
  "    listPrices: this.tool({ description: 'Lists.', ...schemas, handler: async (input) => ({ answer: input.id }) }),",
  "    refundPayment: this.tool({ description: 'Refunds.', ...schemas, handler: async (input) => ({ answer: `refund ${input.id}` }) }),",
  '  };',
  '}',
].join('\n');

function apiTask(cloud: { file(rel: string): string }, name: string): BundleTaskInput {
  return { name, kind: 'api', filePath: cloud.file(`src/apis/${name}.ts`) };
}

function text(bundle: Uint8Array): string {
  return Buffer.from(bundle).toString('utf8');
}

afterEach(async () => {
  await Promise.all(BUILDERS.splice(0).map(async (builder) => await builder.discard()));
  while (TEMP_ROOTS.length > 0) {
    const dir = TEMP_ROOTS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

beforeEach(() => {
  esbuildBuildCalls.count = 0;
  esbuildBuildCalls.outputsInMemory = 0;
  esbuildBuildCalls.withoutMetafile = false;
});

describe('BundleBuilder', () => {
  it('keeps the name of a class that another module of the bundle declares too', async () => {
    const cloud = scaffoldCloud({
      'src/lib/refunds.ts': 'export class Refunds {}',
      'src/apis/refunds.ts': [
        "import { Refunds as Policy } from '../lib/refunds';",
        apiSource('refunds').replace("return { answer: \"ok\" };", 'return { answer: `${Policy.name} ${Refunds.name}` };'),
      ].join('\n'),
    });
    const [built] = await bundleBuilder().build({ siteId: 'site-1', tasks: [apiTask(cloud, 'refunds')], userPoolFilePaths: [] });
    const bundlePath = cloud.file('refunds.cjs');
    fs.writeFileSync(bundlePath, await built.bundle.read());
    const { handler } = createRequire(bundlePath)(bundlePath) as { handler(event: unknown): Promise<{ body: string }> };
    const response = await handler({ version: '2.0', rawPath: '/refunds', requestContext: { http: { method: 'POST', path: '/refunds' } }, headers: {} });
    expect(response.body).toContain('Refunds Refunds');
  }, BUILD_TIMEOUT_MS);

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

    const builder = bundleBuilder();
    const first = await builder.build({
      siteId: 'site-1',
      tasks: [{ name: 'get-cart', kind: 'api', filePath: cloud.file('src/apis/get-cart.ts') }],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
    });

    expect(first).toHaveLength(1);
    expect(first[0].name).toBe('get-cart');
    expect(first[0].lambdaName).toBe(`site-1-${createHash('sha256').update('get-cart').digest('hex').slice(0, 8)}`);
    const firstCode = text(await first[0].bundle.read());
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

    const first = await bundleBuilder().build(input);
    const second = await bundleBuilder().build(input);

    expect(Buffer.from(await second[0].bundle.read()).equals(Buffer.from(await first[0].bundle.read()))).toBe(true);
    expect(second[0].hash).toBe(first[0].hash);
    expect(first[0].hash).toBe(`sha256:${createHash('sha256').update(await first[0].bundle.read()).digest('hex')}`);

    const code = text(await first[0].bundle.read());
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

  it('keeps the finished bundles on disk and not in memory, until they are discarded', async () => {
    const cloud = scaffoldCloud({ 'src/apis/get-cart.ts': apiSource('get-cart'), 'src/apis/add-item.ts': apiSource('add-item') });
    const tasks = [apiTask(cloud, 'get-cart'), apiTask(cloud, 'add-item')];
    const builder = bundleBuilder({ maxEntryPointsPerBuild: 1 });
    const bundles = await builder.build({ siteId: 'site-1', tasks, userPoolFilePaths: [] });
    const directory = esbuildBuildCalls.lastOutdir!;

    expect(esbuildBuildCalls.outputsInMemory).toBe(0);
    expect(fs.readdirSync(directory)).toHaveLength(2);
    for (const { hash, bundle } of bundles) {
      const [once, again] = [await bundle.read(), await bundle.read()];
      // Not `not.toBe`, which also compares two different buffers byte by byte.
      expect(once === again).toBe(false);
      expect(bundle.size).toBe(once.length);
      expect(`sha256:${createHash('sha256').update(once).digest('hex')}`).toBe(hash);
    }

    await builder.discard();
    expect(fs.existsSync(directory)).toBe(false);
    await expect(bundles[0].bundle.read()).rejects.toThrow('ENOENT');
  }, BUILD_TIMEOUT_MS);

  it('discards what a build left that failed', async () => {
    const cloud = scaffoldCloud({ 'src/apis/get-cart.ts': apiSource('get-cart'), 'src/apis/broken.ts': "import { gone } from './gone';\nexport class Broken { value = gone; }" });
    const builder = bundleBuilder({ maxEntryPointsPerBuild: 1 });
    await expect(builder.build({ siteId: 'site-1', tasks: [apiTask(cloud, 'get-cart'), apiTask(cloud, 'broken')], userPoolFilePaths: [] })).rejects.toThrow();
    const directory = esbuildBuildCalls.lastOutdir!;
    expect(fs.existsSync(directory)).toBe(true);
    await builder.discard();
    expect(fs.existsSync(directory)).toBe(false);
  }, BUILD_TIMEOUT_MS);

  it('gives a task the same hash built alone and built beside another task', async () => {
    const cloud = scaffoldCloud({
      'src/apis/get-cart.ts': apiSource('get-cart'),
      'src/apis/add-item.ts': apiSource('add-item', 'added'),
    });
    const builder = bundleBuilder();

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
    const batched = await bundleBuilder({ maxEntryPointsPerBuild: 10 }).build(input);
    expect(esbuildBuildCalls.count).toBe(2);

    esbuildBuildCalls.count = 0;
  esbuildBuildCalls.withoutMetafile = false;
    const single = await bundleBuilder({ maxEntryPointsPerBuild: 11 }).build(input);
    expect(esbuildBuildCalls.count).toBe(1);

    expect(batched.map((bundle) => bundle.name)).toEqual(names);
    expect(single.map((bundle) => bundle.name)).toEqual(names);
    for (let index = 0; index < names.length; index += 1) {
      expect(Buffer.from(await single[index].bundle.read()).equals(Buffer.from(await batched[index].bundle.read()))).toBe(true);
      expect(single[index].hash).toBe(batched[index].hash);
    }
  }, BUILD_TIMEOUT_MS);

  describe("the tools of a connector", () => {
    const tool = (cloud: { file(rel: string): string }, name: string, key: string, definitionHash: string): BundleTaskInput => ({
      name, kind: 'connector-tool', filePath: cloud.file('src/connectors/stripe.ts'), connectorTool: { connector: 'stripe', key, definitionHash },
    });
    const scaffold = () => {
      const cloud = scaffoldCloud({
        'src/connectors/stripe.ts': CONNECTOR,
        'src/user-pools/users.ts': "import { WaldeUserPool } from '@walde.ai/sdk';\nexport class UsersUserPool extends WaldeUserPool { static readonly marker = 'the-pool-marker'; }",
      });
      fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), path.join(cloud.rootDir, 'node_modules/zod'), 'dir');
      return cloud;
    };
    const callOf = (task: string) => ({
      source: 'walde.connector-call', apiVersion: '2026-12-24', task, callId: 'c', callKey: 'k', acceptedAt: '2026-12-24T10:00:00.000Z',
      run: { id: 'r', agent: 'a', profile: 'p' }, arguments: '{"id":"pi_1"}', limitedParameters: [],
    });
    const invoke = async (cloud: { file(rel: string): string }, bundle: Uint8Array, task: string): Promise<unknown> => {
      const bundlePath = cloud.file(`${task}.cjs`);
      fs.writeFileSync(bundlePath, bundle);
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const { handler } = createRequire(bundlePath)(bundlePath) as { handler(event: unknown): Promise<unknown> };
      const answer = await handler(callOf(task));
      vi.mocked(console.log).mockRestore();
      return answer;
    };

    it('wraps one tool per bundle, holds the hash of its definition, and leaves the user pools out', async () => {
      const cloud = scaffold();
      const build = async (hash: string) => (await bundleBuilder().build({
        siteId: 'site-1', tasks: [tool(cloud, 'stripe-list-prices', 'listPrices', hash)], userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
      }))[0];
      const first = await build('hash-of-one-skill');
      expect(text(await first.bundle.read())).toContain('hash-of-one-skill');
      expect(text(await first.bundle.read())).not.toContain('the-pool-marker');
      expect((await build('hash-of-another')).hash).not.toBe(first.hash);
      expect((await build('hash-of-one-skill')).hash).toBe(first.hash);
      expect(await invoke(cloud, await first.bundle.read(), 'stripe-list-prices')).toMatchObject({ outcome: { kind: 'succeeded', output: '{"answer":"pi_1"}' } });
    }, BUILD_TIMEOUT_MS);

    it('holds the tools of one connector in a shared Lambda', async () => {
      const cloud = scaffold();
      const bundles = await bundleBuilder().build({
        siteId: 'site-1', userPoolFilePaths: [],
        tasks: [tool(cloud, 'stripe-list-prices', 'listPrices', 'h1'), tool(cloud, 'stripe-refund-payment', 'refundPayment', 'h2')],
        sharedLambdas: [{ lambdaName: 'site-1-0a1b2c3d', tasks: ['stripe-list-prices', 'stripe-refund-payment'] }],
      });
      expect(await invoke(cloud, await bundles[0].bundle.read(), 'stripe-refund-payment')).toMatchObject({ outcome: { kind: 'succeeded', output: '{"answer":"refund pi_1"}' } });
    }, BUILD_TIMEOUT_MS);
  });

  it('makes no esbuild call and answers no bundle for an empty task list', async () => {
    const result = await bundleBuilder().build({ siteId: 'site-1', tasks: [], userPoolFilePaths: [] });
    expect(result).toEqual([]);
    expect(esbuildBuildCalls.count).toBe(0);
  });

  it('refuses a task file that is not a .ts file before any esbuild call', async () => {
    const cloud = scaffoldCloud({
      'src/apis/get-cart.ts': apiSource('get-cart'),
      'src/apis/legacy.js': 'export class Legacy {}',
    });
    const attempt = bundleBuilder().build({
      siteId: 'site-1',
      tasks: [apiTask(cloud, 'get-cart'), { name: 'legacy', kind: 'api', filePath: cloud.file('src/apis/legacy.js') }],
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(attempt).rejects.toThrow('A task file must be a .ts file');
    expect(esbuildBuildCalls.count).toBe(0);
  });

  it('names the project files each task is built from: not the entry, packages, the SDK or a file whose code was removed', async () => {
    const cloud = scaffoldCloud({
      'node_modules/rates-client/package.json': JSON.stringify({ name: 'rates-client', main: 'index.js' }),
      'node_modules/rates-client/index.js': 'exports.rates = () => [1];',
      'src/lib/rates.ts': "import { rates } from 'rates-client';\nexport function readRates() { return rates(); }",
      'src/lib/unused.ts': "export function neverCalled() { return 'removed'; }",
      'src/lib/types.ts': 'export interface Rate { value: number }',
      'src/user-pools/users.ts': "import { WaldeUserPool } from '@walde.ai/sdk';\nexport class UsersUserPool extends WaldeUserPool {}",
      'src/apis/get-plan.ts': apiSource('get-plan'),
      'src/apis/get-rates.ts': [
        "import { readRates } from '../lib/rates';",
        "import { neverCalled } from '../lib/unused';",
        "import type { Rate } from '../lib/types';",
        apiSource('get-rates').replace('return {', 'const read: Rate[] = readRates().map((value: number) => ({ value })); return { count: read.length,'),
      ].join('\n'),
    });
    const root = fs.realpathSync(cloud.rootDir);

    const bundles = await bundleBuilder().build({
      siteId: 'site-1',
      tasks: [apiTask(cloud, 'get-plan'), apiTask(cloud, 'get-rates')],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
    });

    // The monorepo links the SDK's own dependencies too, which an installed SDK holds under node_modules.
    const ownFiles = (files: readonly string[]): string[] =>
      files.filter((file) => file.startsWith(root)).map((file) => path.relative(root, file));
    expect(bundles.flatMap(({ sourceFilePaths }) => sourceFilePaths).filter((file) => file.startsWith(`${SDK_PACKAGE_ROOT}${path.sep}`))).toEqual([]);
    expect(bundles.map(({ name, sourceFilePaths }) => [name, ownFiles(sourceFilePaths)])).toEqual([
      ['get-plan', ['src/apis/get-plan.ts', 'src/user-pools/users.ts']],
      ['get-rates', ['src/apis/get-rates.ts', 'src/lib/rates.ts', 'src/user-pools/users.ts']],
    ]);
    // The SDK's own code is in the bundle, linked from outside a node_modules directory.
    expect(text(await bundles[0].bundle.read())).toContain('createTaskHandler');
  }, BUILD_TIMEOUT_MS);

  it('names the files that import a module that starts programs, with the package that holds them', async () => {
    const cloud = scaffoldCloud({
      'node_modules/@img/sharp/package.json': JSON.stringify({ name: '@img/sharp', main: 'index.js' }),
      'node_modules/@img/sharp/index.js': "const { Worker } = require('worker_threads'); exports.sharp = () => Worker;",
      'src/lib/convert.ts': "import { spawn } from 'node:child_process';\nimport { readFileSync } from 'fs';\nexport function convert() { return [spawn, readFileSync]; }",
      'src/lib/unused.ts': "import { fork } from 'cluster';\nexport function neverCalled() { return fork; }",
      'src/apis/get-plan.ts': apiSource('get-plan'),
      'src/apis/convert-image.ts': [
        "import { sharp } from '@img/sharp';",
        "import { convert } from '../lib/convert';",
        "import { neverCalled } from '../lib/unused';",
        apiSource('convert-image').replace('return {', 'return { sharp, convert,'),
      ].join('\n'),
    });
    const root = fs.realpathSync(cloud.rootDir);
    const bundles = await bundleBuilder().build({
      siteId: 'site-1',
      tasks: [apiTask(cloud, 'convert-image'), apiTask(cloud, 'get-plan')],
      userPoolFilePaths: [],
    });
    const own = bundles.map(({ builtinImports }) => builtinImports.filter(({ filePath }) => filePath.startsWith(root)).map((found) => ({ ...found, filePath: path.relative(root, found.filePath) })));
    expect(own).toEqual([[
      { module: 'worker_threads', filePath: 'node_modules/@img/sharp/index.js', packageName: '@img/sharp' },
      { module: 'child_process', filePath: 'src/lib/convert.ts', packageName: '' },
    ], []]);
    // What every bundle holds is the SDK's and the AWS packages', which the push leaves out.
    const others = bundles[1].builtinImports.map(({ packageName }) => packageName);
    expect(others.filter((name) => !/^(@walde\.ai\/sdk$|@aws-sdk\/|@smithy\/)/.test(name))).toEqual([]);
  }, BUILD_TIMEOUT_MS);

  it('hands the context of Lambda to the task of a dedicated and of a shared Lambda (#2053)', async () => {
    const readsTime = (name: string): string => apiSource(name).replace('answer: "ok"', 'answer: this.context.signal.aborted ? "stopped" : "running"');
    const cloud = scaffoldCloud({ 'src/apis/get-plan.ts': readsTime('get-plan'), 'src/apis/get-rates.ts': readsTime('get-rates') });
    const tasks = ['get-plan', 'get-rates'].map((name) => ({ ...apiTask(cloud, name), routeName: name }));
    const build = async (sharedLambdas: { lambdaName: string; tasks: string[] }[]): Promise<Uint8Array> =>
      await (await bundleBuilder().build({ siteId: 'site-1', tasks, userPoolFilePaths: [], sharedLambdas }))[0].bundle.read();
    const context = { functionName: 'f', awsRequestId: 'r', logGroupName: 'g', logStreamName: 's', getRemainingTimeInMillis: () => 0 };
    vi.spyOn(console, 'log').mockImplementation(() => undefined);

    for (const [index, bundle] of [await build([]), await build([{ lambdaName: 'site-1-5f1c9a2e', tasks: ['get-plan', 'get-rates'] }])].entries()) {
      const file = path.join(cloud.rootDir, `loaded-${index}.cjs`);
      fs.writeFileSync(file, bundle);
      const { handler } = createRequire(file)(file) as { handler(event: unknown, context: unknown): Promise<{ body: string }> };
      const answer = await handler({ routeKey: 'GET /get-plan', requestContext: { http: { method: 'GET', path: '/get-plan' } } }, context);
      expect(JSON.parse(answer.body)).toMatchObject({ payload: { answer: 'stopped' } });
    }
    vi.mocked(console.log).mockRestore();
  }, BUILD_TIMEOUT_MS);

  it('builds the bytes esbuild builds without a metafile, so hashes do not change', async () => {
    const cloud = scaffoldCloud({ 'src/apis/get-plan.ts': apiSource('get-plan') });
    const build = async (): Promise<string> =>
      (await bundleBuilder().build({ siteId: 'site-1', tasks: [apiTask(cloud, 'get-plan')], userPoolFilePaths: [] }))[0].hash;

    const withMetafile = await build();
    esbuildBuildCalls.withoutMetafile = true;
    // Without the metafile the build cannot name its sources, so the raw output is read from the call.
    await expect(build()).rejects.toThrow();

    expect(`sha256:${createHash('sha256').update(esbuildBuildCalls.lastOutput!).digest('hex')}`).toBe(withMetafile);
  }, BUILD_TIMEOUT_MS);

  describe('a shared Lambda', () => {
    const LAMBDA = 'site-1-5f1c9a2e';

    /** Loads a bundle as Lambda does and answers its handler. */
    function handlerOf(bundle: Uint8Array, directory: string): (event: unknown) => Promise<{ statusCode: number; body: string }> {
      const file = path.join(directory, `loaded-${createHash('sha256').update(bundle).digest('hex').slice(0, 8)}.cjs`);
      fs.writeFileSync(file, bundle);
      return (createRequire(file)(file) as { handler: (event: unknown) => Promise<{ statusCode: number; body: string }> }).handler;
    }

    it('holds every task in one bundle with one copy of the SDK, the same whatever the order of the tasks', async () => {
      const cloud = scaffoldCloud({
        'src/apis/get-order.ts': apiSource('get-order', 'one order'),
        'src/apis/list-orders.ts': apiSource('list-orders', 'all orders'),
        'src/apis/health.ts': apiSource('health'),
      });
      const tasks = ['list-orders', 'health', 'get-order'].map((name) => ({ ...apiTask(cloud, name), routeName: name }));
      const build = async (input: BundleTaskInput[], names: string[]) => await bundleBuilder().build({
        siteId: 'site-1', tasks: input, userPoolFilePaths: [], sharedLambdas: [{ lambdaName: LAMBDA, tasks: names }],
      });

      const bundles = await build(tasks, ['list-orders', 'get-order']);
      const [list, health, get] = bundles;
      expect(bundles.map(({ name, lambdaName, sharedLambda }) => [name, lambdaName, sharedLambda])).toEqual([
        ['list-orders', LAMBDA, true], ['health', health.lambdaName, false], ['get-order', LAMBDA, true],
      ]);
      expect(list.bundle).toBe(get.bundle);
      expect(list.hash).toBe(get.hash);
      expect(list.bundle.size).toBeLessThan(health.bundle.size * 1.2);
      expect((await build([...tasks].reverse(), ['get-order', 'list-orders'])).find(({ name }) => name === 'get-order')?.hash).toBe(get.hash);

      // The Lambda of its own is byte for byte the one built without any shared Lambda.
      const [alone] = await bundleBuilder().build({ siteId: 'site-1', tasks: [apiTask(cloud, 'health')], userPoolFilePaths: [] });
      expect(health.hash).toBe(alone.hash);
    }, BUILD_TIMEOUT_MS);

    it('names for each task only the files that task is built from', async () => {
      const cloud = scaffoldCloud({
        'src/lib/erp.ts': "export const erp = () => 'erp';",
        'src/user-pools/users.ts': "import { WaldeUserPool } from '@walde.ai/sdk';\nexport class UsersUserPool extends WaldeUserPool {}",
        'src/apis/get-order.ts': apiSource('get-order'),
        'src/apis/put-order.ts': `import { erp } from '../lib/erp';\n${apiSource('put-order').replace('answer: "ok"', 'answer: erp()')}`,
      });
      const root = fs.realpathSync(cloud.rootDir);
      const bundles = await bundleBuilder().build({
        siteId: 'site-1',
        tasks: [apiTask(cloud, 'get-order'), apiTask(cloud, 'put-order')],
        userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
        sharedLambdas: [{ lambdaName: LAMBDA, tasks: ['get-order', 'put-order'] }],
      });
      expect(bundles.map(({ name, sourceFilePaths }) =>
        [name, sourceFilePaths.filter((file) => file.startsWith(root)).map((file) => path.relative(root, file))])).toEqual([
        ['get-order', ['src/apis/get-order.ts', 'src/user-pools/users.ts']],
        ['put-order', ['src/apis/put-order.ts', 'src/lib/erp.ts', 'src/user-pools/users.ts']],
      ]);
    }, BUILD_TIMEOUT_MS);

    it('answers each route with its own task once loaded, and a module that throws fails its own route alone, every time', async () => {
      const cloud = scaffoldCloud({
        'src/apis/broken.ts': `${apiSource('broken')}\nthrow new Error('no ERP');`,
        'src/apis/get-order.ts': apiSource('get-order', 'one order'),
      });
      const [bundle] = await bundleBuilder().build({
        siteId: 'site-1',
        tasks: [['broken', 'broken'], ['get-order', 'orders/one']].map(([name, routeName]) => ({ ...apiTask(cloud, name), routeName })),
        userPoolFilePaths: [],
        sharedLambdas: [{ lambdaName: LAMBDA, tasks: ['broken', 'get-order'] }],
      });
      vi.spyOn(console, 'log').mockImplementation(() => undefined);
      const handler = handlerOf(await bundle.bundle.read(), cloud.rootDir);
      const statuses: number[] = [];
      for (const route of ['broken', 'broken', 'orders/one', 'get-order']) {
        statuses.push((await handler({ routeKey: `POST /${route}`, requestContext: { http: { method: 'POST' } } })).statusCode);
      }
      expect(statuses).toEqual([500, 500, 200, 500]);
      expect(JSON.parse((await handler({ routeKey: 'GET /orders/one' })).body)).toMatchObject({ payload: { answer: 'one order' } });
      vi.mocked(console.log).mockRestore();
    }, BUILD_TIMEOUT_MS);

    it('refuses more than 50 MB of code, naming the tasks', async () => {
      const cloud = scaffoldCloud({
        'src/apis/get-order.ts': apiSource('get-order'),
        'src/apis/list-orders.ts': `import { data } from '../lib/data';\n${apiSource('list-orders').replace('answer: "ok"', 'answer: data')}`,
        'src/lib/data.ts': `export const data = "${'x'.repeat(SHARED_BUNDLE_MAX_BYTES)}";`,
      });
      const attempt = bundleBuilder().build({
        siteId: 'site-1',
        tasks: [apiTask(cloud, 'get-order'), apiTask(cloud, 'list-orders')],
        userPoolFilePaths: [],
        sharedLambdas: [{ lambdaName: LAMBDA, tasks: ['get-order', 'list-orders'] }],
      });
      await expect(attempt).rejects.toThrow(
        /^The shared Lambda of get-order, list-orders would hold \d+\.\d MB of code; a shared Lambda holds at most 50 MB\. Split the runtime in two, or give the largest task a dedicated runtime\.$/,
      );
    }, BUILD_TIMEOUT_MS);
  });

  describe('the gate of a project with feeds', () => {
    const feedSource = (name: string): string => [
      "import { WaldeAuth, WaldeFeed, WaldeInput } from '@walde.ai/sdk';",
      `export class ${kebabToPascal(name)} extends WaldeFeed {`,
      '  readonly params = WaldeInput.none();',
      '  readonly message = { safeParse: (value: unknown) => ({ success: true as const, data: value as { text: string } }) };',
      '  readonly auth = WaldeAuth.public();',
      '}',
    ].join('\n');
    const usersPool = "import { WaldeUserPool } from '@walde.ai/sdk';\nexport class UsersUserPool extends WaldeUserPool {}\n";

    it('builds one more bundle, after the tasks, that answers AppSync for every feed', async () => {
      const cloud = scaffoldCloud({
        'src/apis/get-cart.ts': apiSource('get-cart'),
        'src/feeds/announcements.ts': feedSource('announcements'),
        'src/feeds/stock.ts': feedSource('stock'),
        'src/user-pools/users.ts': usersPool,
      });
      const feeds = [cloud.file('src/feeds/stock.ts'), cloud.file('src/feeds/announcements.ts')];
      const input = { siteId: 'site-1', tasks: [apiTask(cloud, 'get-cart')], userPoolFilePaths: [cloud.file('src/user-pools/users.ts')] };
      const built = await bundleBuilder().build({ ...input, feedFilePaths: feeds });
      expect(built.map((bundle) => bundle.name)).toEqual(['get-cart', 'walde-feed-gate']);
      expect(built[1].lambdaName).toMatch(/^site-1-[0-9a-f]{8}$/);

      // The order of the files does not change the gate, and the feeds do not change a task.
      const again = await bundleBuilder().build({ ...input, feedFilePaths: [...feeds].reverse() });
      expect(again[1].hash).toBe(built[1].hash);
      const without = await bundleBuilder().build(input);
      expect(without.map((bundle) => bundle.hash)).toEqual([built[0].hash]);

      // A project with feeds and no task still gets its gate.
      const alone = await bundleBuilder().build({ ...input, tasks: [], feedFilePaths: feeds });
      expect(alone.map((bundle) => bundle.hash)).toEqual([built[1].hash]);

      const file = cloud.file('gate.cjs');
      fs.writeFileSync(file, await built[1].bundle.read());
      const { handler } = createRequire(file)(file) as { handler(event: unknown): Promise<unknown> };
      const token = Buffer.from(JSON.stringify({ v: 1, idToken: '', params: {} })).toString('base64url');
      const subscribe = async (feed: string): Promise<unknown> => await handler({
        authorizationToken: token,
        requestContext: {
          operation: 'EVENT_SUBSCRIBE',
          channelNamespaceName: feed,
          channel: feedChannelPath({ feed, generation: feedGenerationAt(Date.now()), params: {} }),
        },
      });
      expect(await subscribe('stock')).toEqual({ isAuthorized: true, ttlOverride: 0 });
      expect(await subscribe('announcements')).toEqual({ isAuthorized: true, ttlOverride: 0 });
      expect(await subscribe('elsewhere')).toEqual({ isAuthorized: false, ttlOverride: 0 });
    }, BUILD_TIMEOUT_MS);
  });

  describe('the upgrade function of a workflow', () => {
    const VERSIONS = [
      "import { WaldeWorkflowVersion } from '@walde.ai/sdk';",
      "import { z } from 'zod';",
      'const Old = z.object({ message: z.string() });',
      'const New = z.object({ message: z.string(), count: z.number() });',
      "class FlowV2 extends WaldeWorkflowVersion { static readonly version = '2'; static readonly stateSchema = New; }",
      "export class FlowV1 extends WaldeWorkflowVersion { static readonly version = '1'; static readonly stateSchema = Old;",
      '  static upgrade(state: z.infer<typeof Old>): z.infer<typeof New> { return { ...state, count: 1 }; } }',
      'export { FlowV2 as Newest };',
    ].join('\n');
    const workflow = "import { WaldeWorkflow } from '@walde.ai/sdk';\nimport { GetCart } from '../apis/get-cart';\nexport class OrdersWorkflow extends WaldeWorkflow<unknown> { task = GetCart; }\n";

    const build = async (answer: string) => {
      const cloud = scaffoldCloud({
        'src/apis/get-cart.ts': apiSource('get-cart', answer), 'src/workflows/orders.ts': workflow, 'src/workflows/orders.versions.ts': VERSIONS,
      });
      fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), cloud.file('node_modules/zod'), 'dir');
      const bundles = await bundleBuilder().build({
        siteId: 'site-1',
        tasks: [apiTask(cloud, 'get-cart')],
        userPoolFilePaths: [],
        workflowUpgrades: [{ taskName: 'orders.upgrade', workflow: 'orders', versionsFilePath: cloud.file('src/workflows/orders.versions.ts'), exportNames: ['Newest', 'FlowV1'] }],
      });
      return { cloud, bundles };
    };

    it('holds the versions file and none of the tasks, so a changed task leaves its hash alone', async () => {
      const [{ cloud, bundles }, changed] = [await build('ok'), await build('changed')];
      const [task, upgrade] = bundles;

      expect(bundles.map(({ name }) => name)).toEqual(['get-cart', 'orders.upgrade']);
      expect([upgrade.lambdaName, upgrade.sharedLambda]).toEqual([`site-1-${createHash('sha256').update('orders.upgrade').digest('hex').slice(0, 8)}`, false]);
      const root = fs.realpathSync(cloud.file('src'));
      expect(upgrade.sourceFilePaths.filter((file) => file.startsWith(root)).map((file) => path.relative(root, file))).toEqual(['workflows/orders.versions.ts']);
      expect(changed.bundles[0].hash).not.toBe(task.hash);
      expect(changed.bundles[1].hash).toBe(upgrade.hash);
    }, BUILD_TIMEOUT_MS);

    it('answers the engine with the classes in the order of the chain', async () => {
      const { cloud, bundles } = await build('ok');
      const bundlePath = cloud.file('orders.upgrade.cjs');
      fs.writeFileSync(bundlePath, await bundles[1].bundle.read());
      const { handler } = createRequire(bundlePath)(bundlePath) as { handler: (event: unknown, context: unknown) => Promise<unknown> };

      expect(await handler({
        waldeInvocation: 'workflow-upgrade', apiVersion: '2026-12-24', workflow: 'orders', fromClass: '1', toClass: '2', state: { message: 'hi' },
      }, { awsRequestId: 'request-1' })).toEqual({ apiVersion: '2026-12-24', status: 'upgraded', state: { message: 'hi', count: 1 } });
    }, BUILD_TIMEOUT_MS);
  });
});
