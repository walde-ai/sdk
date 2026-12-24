import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { type ViteDevServer, createViteServer } from 'vitest/node';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldProjectWorkspace } from '../workspace/scaffold-project-workspace';

/**
 * The scaffolded `dev/ui/vite.config.ts`, run by Vite in front of a stand-in
 * dev server that records what reaches it. The proxy connects from this
 * machine, so whatever it forwards passes the dev server's loopback check.
 */
describe('the Vite proxy walde init scaffolds', () => {
  let root: string;
  let upstream: http.Server;
  let vite: ViteDevServer;
  const forwarded: string[] = [];

  beforeEach(async () => {
    forwarded.length = 0;
    upstream = http.createServer((request, response) => {
      forwarded.push(request.url ?? '');
      response.end('dev server');
    });
    // Both servers take every interface: one on 127.0.0.1 alone would answer in
    // place of a dev server another suite runs on the same port.
    await new Promise<void>((resolve) => upstream.listen(0, resolve));

    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-proxy-'));
    await new ScaffoldProjectWorkspace(new FileSystemScaffoldingRepo()).execute({ targetPath: root });
    const configFile = path.join(root, 'dev/ui/vite.config.ts');
    // The proxy alone is under test: the packages of the project are not installed.
    const config = fs.readFileSync(configFile, 'utf8')
      .replace("import { defineConfig } from 'vite';", 'const defineConfig = (config: unknown) => config;')
      .replace("import vue from '@vitejs/plugin-vue';", '')
      .replace('plugins: [vue()],', '')
      .replace('http://localhost:3001', `http://127.0.0.1:${(upstream.address() as AddressInfo).port}`);
    fs.writeFileSync(configFile, config);
    // Without inline PostCSS options Vite looks for a config file on disk and
    // does not wait for the search, which then outlives a short test and
    // rejects once `root` is deleted.
    vite = await createViteServer({ root: path.dirname(configFile), configFile, logLevel: 'silent', server: { port: 0, host: true }, optimizeDeps: { noDiscovery: true }, css: { postcss: {} } });
    await vite.listen();
  });

  afterEach(async () => {
    await vite.close();
    await new Promise((resolve) => upstream.close(resolve));
    fs.rmSync(root, { recursive: true, force: true });
  });

  /** Sends the path as written: `fetch` would normalize it first. */
  const request = (rawPath: string): Promise<number | undefined> => new Promise((resolve, reject) => {
    const { port } = vite.httpServer?.address() as AddressInfo;
    http.request({ host: '127.0.0.1', port, path: rawPath, method: 'POST', headers: { 'x-walde-dev': '1' } }, (response) => {
      response.resume();
      resolve(response.statusCode);
    }).on('error', reject).end('{}');
  });

  it('forwards every path the frontend uses', async () => {
    const paths = ['/_walde/api/get-order?a=1', '/_walde/auth/users/token', '/_walde/files/avatars/dev/a.png', '/_walde/manifests/user-pools.json'];
    for (const used of paths) {
      expect(await request(used)).toBe(200);
    }
    expect(forwarded).toEqual(paths);
  });

  it.each([
    '/_walde/dev/tools/get-order',
    '/_walde/dev/triggers/digest/nightly',
    '/_walde//dev/tools/get-order',
    '/_walde/\\dev/tools/get-order',
    '/_walde/./dev/tools/get-order',
    '/_walde/api/../dev/tools/get-order',
    '/_walde/api/%2e%2e/dev/tools/get-order',
  ])('answers 404 for %s and forwards nothing', async (rawPath) => {
    expect(await request(rawPath)).toBe(404);
    expect(forwarded).toEqual([]);
  });
});
