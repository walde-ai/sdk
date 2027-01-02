import { createHash } from 'crypto';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { BundleBuilder } from '@/sdk/infra/adapters/bundle-builder';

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
// The entry's calls, as esbuild writes a call of an imported function.
const PRESET_API_CALL = /\(0, import_\w+\.presetApiClass\)\(/;
const COLLECT_CALL = /\(0, import_\w+\.collectProjectUserPools\)\(/;

function scaffoldCloud(files: Record<string, string>): { file(rel: string): string } {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-bundle-presets-spec-'));
  TEMP_ROOTS.push(rootDir);
  fs.mkdirSync(path.join(rootDir, 'node_modules/@walde.ai'), { recursive: true });
  fs.symlinkSync(SDK_PACKAGE_ROOT, path.join(rootDir, 'node_modules/@walde.ai/sdk'), 'dir');
  fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ name: 'cloud', private: true }), 'utf-8');
  for (const [rel, content] of Object.entries(files)) {
    const abs = path.join(rootDir, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, content, 'utf-8');
  }
  return { file: (rel: string): string => path.join(rootDir, rel) };
}

const AUTH_PRESET = [
  "import { WaldeAuthPreset } from '@walde.ai/sdk/node';",
  '',
  'export class Auth extends WaldeAuthPreset {}',
  '',
].join('\n');

const GET_CART = [
  "import { WaldeApi } from '@walde.ai/sdk';",
  'export class GetCart extends WaldeApi<undefined, { ok: boolean }> {',
  '  readonly inputSchema = { safeParse: (x: unknown) => ({ success: true, data: x as undefined }) };',
  '  async handler() { return { ok: true }; }',
  '}',
].join('\n');

afterEach(async () => {
  await Promise.all(BUILDERS.splice(0).map(async (builder) => await builder.discard()));
  while (TEMP_ROOTS.length > 0) {
    const dir = TEMP_ROOTS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('BundleBuilder presets', () => {
  it('builds a preset API from the preset file, named and hashed after its task name', async () => {
    const cloud = scaffoldCloud({ 'src/presets/auth.ts': AUTH_PRESET });
    const bundles = await bundleBuilder().build({
      siteId: 'site-1',
      tasks: [
        { name: 'auth-me', kind: 'api', filePath: cloud.file('src/presets/auth.ts'), presetApi: { preset: 'auth', key: 'me' } },
      ],
      userPoolFilePaths: [],
      presetFilePaths: [cloud.file('src/presets/auth.ts')],
    });

    expect(bundles).toHaveLength(1);
    expect(bundles[0].name).toBe('auth-me');
    expect(bundles[0].lambdaName).toBe(`site-1-${createHash('sha256').update('auth-me').digest('hex').slice(0, 8)}`);
    const code = Buffer.from(await bundles[0].bundle.read()).toString('utf8');
    expect(code).toMatch(PRESET_API_CALL);
    expect(code).toMatch(COLLECT_CALL);
    expect(code).toContain('"auth-me"');
  }, BUILD_TIMEOUT_MS);

  it('imports every preset into a task file bundle, so the runtime knows the preset pools', async () => {
    const cloud = scaffoldCloud({ 'src/presets/auth.ts': AUTH_PRESET, 'src/apis/get-cart.ts': GET_CART });
    const withPresets = await bundleBuilder().build({
      siteId: 'site-1',
      tasks: [{ name: 'get-cart', kind: 'api', filePath: cloud.file('src/apis/get-cart.ts') }],
      userPoolFilePaths: [],
      presetFilePaths: [cloud.file('src/presets/auth.ts')],
    });
    const code = Buffer.from(await withPresets[0].bundle.read()).toString('utf8');
    expect(code).toMatch(COLLECT_CALL);
    expect(code).not.toMatch(PRESET_API_CALL);

    const without = await bundleBuilder().build({
      siteId: 'site-1',
      tasks: [{ name: 'get-cart', kind: 'api', filePath: cloud.file('src/apis/get-cart.ts') }],
      userPoolFilePaths: [],
    });
    expect(Buffer.from(await without[0].bundle.read()).toString('utf8')).not.toMatch(COLLECT_CALL);
    expect(without[0].hash).not.toBe(withPresets[0].hash);
  }, BUILD_TIMEOUT_MS);
});
