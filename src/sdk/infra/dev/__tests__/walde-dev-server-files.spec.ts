import * as fs from 'fs';
import * as http from 'http';
import * as net from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

/**
 * File stores under `walde dev` (spec issues/2026-12-18-file-storage
 * spec-01): the files directory beside the stores, the local engine under
 * `dev/cloud/.walde/files`, and the download route a minted target points at.
 */
describe('WaldeDevServer: the local file stores', () => {
  let root: string;
  let cloud: string;
  let server: WaldeDevServer | null = null;
  let port: number;
  const lines: string[] = [];

  function write(relativePath: string, source: string): void {
    const filePath = path.join(cloud, 'src', relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, source);
  }

  const CONTRACT_SCANS = `
import { WaldeFiles } from '${SDK_ENTRY}';
export class ContractScans extends WaldeFiles {
  static readonly accept = ['application/pdf'];
}`;

  const SCAN_DESK = `
import { WaldeApi } from '${SDK_ENTRY}';
import { ContractScans } from '../files/contract-scans.ts';
export class ScanDesk extends WaldeApi<{ path: string; text: string }, unknown> {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { path: string; text: string } }) };
  readonly permissions = [ContractScans.grant().read().write()];
  async handler(input: { path: string; text: string }): Promise<unknown> {
    const scans = this.cloud().files(ContractScans);
    const put = await scans.put(input.path, { body: input.text, contentType: 'application/pdf' }).resolve();
    if (put.isErr()) {
      return { error: put.unwrapErr().message };
    }
    const target = await scans.downloadTarget(input.path).resolve();
    return target.isOk() ? target.unwrap() : { error: target.unwrapErr().message };
  }
}`;

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => {
      lines.push(line);
    });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-files-'));
    cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    fs.mkdirSync(path.join(cloud, 'src/stores'), { recursive: true });
    port = await freePort();
  });

  afterEach(async () => {
    if (server !== null) {
      await server.stop();
      server = null;
    }
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  function start(): WaldeDevServer {
    server = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
    });
    return server;
  }

  it('stores a file under .walde/files and serves its download target with the stored content type', async () => {
    write('files/contract-scans.ts', CONTRACT_SCANS);
    write('tasks/scan-desk.ts', SCAN_DESK);
    await start().start();
    expect(lines.some((line) => /^Local file store: contract-scans \(.*\.walde[\\/]files[\\/]contract-scans\)$/.test(line))).toBe(true);

    const response = await fetch(`http://127.0.0.1:${port}/_walde/api/scan-desk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: 'tenants/acme/a.pdf', text: 'hello' }),
    });
    expect(response.status).toBe(200);
    const target = ((await response.json()) as { payload: { path: string; url: string; expiresAt: string } }).payload;
    expect(target.path).toBe('tenants/acme/a.pdf');
    expect(target.url.startsWith(`http://localhost:${port}/_walde/files/contract-scans/tenants/acme/a.pdf?waldeExpires=`)).toBe(true);
    expect(fs.readFileSync(path.join(cloud, '.walde/files/contract-scans/tenants/acme/a.pdf'), 'utf8')).toBe('hello');

    const download = await fetch(target.url.replace('localhost', '127.0.0.1'));
    expect(download.status).toBe(200);
    expect(download.headers.get('content-type')).toBe('application/pdf');
    expect(download.headers.get('content-length')).toBe('5');
    expect(await download.text()).toBe('hello');

    const head = await fetch(target.url.replace('localhost', '127.0.0.1'), { method: 'HEAD' });
    expect(head.status).toBe(200);

    const tampered = await fetch(target.url.replace('localhost', '127.0.0.1').replace('a.pdf', 'b.pdf'));
    expect(tampered.status).toBe(403);
    const unsigned = await fetch(`http://127.0.0.1:${port}/_walde/files/contract-scans/tenants/acme/a.pdf`);
    expect(unsigned.status).toBe(403);

    fs.rmSync(path.join(cloud, '.walde/files/contract-scans/tenants/acme/a.pdf'));
    const gone = await fetch(target.url.replace('localhost', '127.0.0.1'));
    expect(gone.status).toBe(404);
  });

  const AVATARS = `
import { WaldeFiles } from '${SDK_ENTRY}';
export class Avatars extends WaldeFiles {
  static readonly access = WaldeFiles.PUBLIC;
  static readonly accept = ['image/png', 'application/pdf'];
  static readonly maxSizeBytes = 8;
}`;

  const AVATAR_DESK = `
import { WaldeApi } from '${SDK_ENTRY}';
import { Avatars } from '../files/avatars.ts';
export class AvatarDesk extends WaldeApi<{ path: string; contentType: string }, unknown> {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { path: string; contentType: string } }) };
  readonly permissions = [Avatars.grant().write()];
  async handler(input: { path: string; contentType: string }): Promise<unknown> {
    const target = await this.cloud().files(Avatars).uploadTarget(input.path, { contentType: input.contentType }).resolve();
    return target.isOk() ? target.unwrap() : { error: target.unwrapErr().message };
  }
}`;

  interface UploadTargetBody {
    readonly path: string;
    readonly method: string;
    readonly url: string;
    readonly fields: Record<string, string>;
    readonly expiresAt: string;
  }

  async function mintUpload(pathName: string, contentType: string): Promise<UploadTargetBody> {
    const response = await fetch(`http://127.0.0.1:${port}/_walde/api/avatar-desk`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ path: pathName, contentType }),
    });
    expect(response.status).toBe(200);
    return ((await response.json()) as { payload: UploadTargetBody }).payload;
  }

  function formOf(target: UploadTargetBody, fields: Record<string, string>, file: Blob): FormData {
    const form = new FormData();
    for (const [name, value] of Object.entries({ ...target.fields, ...fields })) {
      form.append(name, value);
    }
    form.append('file', file);
    return form;
  }

  it('takes an upload posted with a minted target, and serves a public store without a token', async () => {
    write('files/avatars.ts', AVATARS);
    write('tasks/avatar-desk.ts', AVATAR_DESK);
    await start().start();

    const target = await mintUpload('u/1.png', 'image/png');
    expect(target.method).toBe('POST');
    expect(target.url).toBe(`http://localhost:${port}/_walde/files/avatars/u/1.png`);
    const url = target.url.replace('localhost', '127.0.0.1');

    const uploaded = await fetch(url, { method: 'POST', body: formOf(target, {}, new Blob(['png!'], { type: 'image/png' })) });
    expect(uploaded.status).toBe(204);
    expect(uploaded.headers.get('access-control-allow-origin')).toBe('*');
    expect(fs.readFileSync(path.join(cloud, '.walde/files/avatars/u/1.png'), 'utf8')).toBe('png!');

    const served = await fetch(`http://127.0.0.1:${port}/_walde/files/avatars/u/1.png`);
    expect(served.status).toBe(200);
    expect(served.headers.get('content-type')).toBe('image/png');
    expect(served.headers.get('x-content-type-options')).toBe('nosniff');
    expect(served.headers.get('content-disposition')).toBeNull();
    expect(await served.text()).toBe('png!');

    const pdfTarget = await mintUpload('doc.pdf', 'application/pdf');
    await fetch(pdfTarget.url.replace('localhost', '127.0.0.1'), { method: 'POST', body: formOf(pdfTarget, {}, new Blob(['%PDF'])) });
    const pdf = await fetch(`http://127.0.0.1:${port}/_walde/files/avatars/doc.pdf`);
    expect(pdf.headers.get('content-disposition')).toBe('attachment');

    const preflight = await fetch(url, { method: 'OPTIONS' });
    expect(preflight.status).toBe(204);
  });

  it('answers 403 for a tampered or expired upload token, and 400 for a size or a content type the store refuses', async () => {
    write('files/avatars.ts', AVATARS);
    write('tasks/avatar-desk.ts', AVATAR_DESK);
    await start().start();
    const target = await mintUpload('u/1.png', 'image/png');
    const url = target.url.replace('localhost', '127.0.0.1');
    const file = new Blob(['png!']);

    const tampered = await fetch(url, { method: 'POST', body: formOf(target, { waldeContentType: 'application/pdf' }, file) });
    expect(tampered.status).toBe(403);
    expect(await tampered.text()).toContain('<Code>AccessDenied</Code>');
    const otherPath = await fetch(url.replace('1.png', '2.png'), { method: 'POST', body: formOf(target, {}, file) });
    expect(otherPath.status).toBe(403);
    const expired = await fetch(url, { method: 'POST', body: formOf(target, { waldeExpires: '1' }, file) });
    expect(expired.status).toBe(403);

    const tooLarge = await fetch(url, { method: 'POST', body: formOf(target, {}, new Blob(['123456789'])) });
    expect(tooLarge.status).toBe(400);
    expect(await tooLarge.text()).toContain('<Code>EntityTooLarge</Code>');
    const empty = await fetch(url, { method: 'POST', body: formOf(target, {}, new Blob([])) });
    expect(empty.status).toBe(400);
    expect(await empty.text()).toContain('<Code>EntityTooSmall</Code>');
    expect(fs.existsSync(path.join(cloud, '.walde/files/avatars/u/1.png'))).toBe(false);

    const refusedType = await mintUpload('u/1.gif', 'image/gif');
    expect((refusedType as unknown as { error: string }).error).toContain('image/gif');
  });

  it('refuses a body whose Content-Length is over maxSizeBytes before reading it', async () => {
    write('files/avatars.ts', AVATARS);
    write('tasks/avatar-desk.ts', AVATAR_DESK);
    await start().start();
    const status = await new Promise<number>((resolve, reject) => {
      const request = http.request({
        host: '127.0.0.1',
        port,
        method: 'POST',
        path: '/_walde/files/avatars/u/1.png',
        headers: { 'Content-Type': 'multipart/form-data; boundary=x', 'Content-Length': String(10 * 1024 * 1024) },
      }, (response) => {
        response.resume();
        resolve(response.statusCode ?? 0);
        request.destroy();
      });
      request.on('error', (error) => (error.message.includes('socket hang up') || error.message.includes('EPIPE') || error.message.includes('ECONNRESET') ? undefined : reject(error)));
      request.write('--x\r\n');
    });
    expect(status).toBe(400);
  });

  it('keeps answering 403 to an unsigned read of a private store', async () => {
    write('files/contract-scans.ts', CONTRACT_SCANS);
    await start().start();
    const unsigned = await fetch(`http://127.0.0.1:${port}/_walde/files/contract-scans/a.pdf`);
    expect(unsigned.status).toBe(403);
  });

  it('refuses to start when a task grants a file store the files directory does not define', async () => {
    write('tasks/scan-desk.ts', SCAN_DESK.replace(`import { ContractScans } from '../files/contract-scans.ts';`, `import { ContractScans } from '../elsewhere/contract-scans.ts';`));
    write('elsewhere/contract-scans.ts', CONTRACT_SCANS);
    await expect(start().start()).rejects.toThrow(/grants the file store "contract-scans", which the files directory does not define/);
    server = null;
  });

  it('refuses to start when a file store file breaks a rule', async () => {
    write('files/contract-scans.ts', CONTRACT_SCANS.replace("['application/pdf']", "['PDF']"));
    await expect(start().start()).rejects.toThrow(/breaks rule 4/);
    server = null;
  });
});

async function freePort(): Promise<number> {
  return await new Promise<number>((resolve, reject) => {
    const probe = net.createServer();
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      if (address === null || typeof address === 'string') {
        probe.close();
        reject(new Error('Failed to allocate port'));
        return;
      }
      probe.close(() => resolve(address.port));
    });
  });
}
