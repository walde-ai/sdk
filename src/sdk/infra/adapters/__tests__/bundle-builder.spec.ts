import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { BundleBuilder } from '@/sdk/infra/adapters/bundle-builder';

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const TEMP_ROOTS: string[] = [];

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

afterEach(() => {
  while (TEMP_ROOTS.length > 0) {
    const dir = TEMP_ROOTS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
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
    const firstCode = Buffer.from(first[0].bundle).toString('utf8');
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
  });
});
