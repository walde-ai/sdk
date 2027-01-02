import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const REPORT = `
import { WaldeApi, WaldeStaff } from '${SDK_ENTRY}';
export class ReportImport extends WaldeApi<{ title: string }, unknown> {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { title: string } }) };
  readonly permissions = [WaldeStaff.grant().notify()] as const;
  async handler({ title }: { title: string }): Promise<unknown> {
    const told = await this.cloud().waldeStaff().notify({ title, body: 'One column is new.' }).resolve();
    return told.isOk() ? told.unwrap() : { error: told.unwrapErr().message };
  }
}`;

describe("WaldeDevServer: Walde's staff", () => {
  let root: string;
  let server: WaldeDevServer | null = null;
  const lines: string[] = [];

  beforeEach(() => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-staff-'));
  });
  afterEach(async () => {
    await server?.stop();
    server = null;
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('shows a notification in the terminal, and refuses what Walde would refuse', async () => {
    const cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    fs.writeFileSync(path.join(cloud, 'src/tasks/report-import.ts'), REPORT);
    const port = await freePort();
    server = new WaldeDevServer({
      port,
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
    });
    await server.start();
    const report = async (title: string): Promise<unknown> => {
      const response = await fetch(`http://127.0.0.1:${port}/_walde/api/report-import`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ title }) });
      return ((await response.json()) as { payload: unknown }).payload;
    };

    expect(await report('Import stopped')).toEqual({ notificationId: expect.stringMatching(/^local-/) });
    expect(lines).toContain('[walde staff] "Import stopped"');
    expect(await report('')).toEqual({ error: 'waldeStaff().notify(): the title is empty.' });
    // The start bundles the whole SDK.
  }, 60_000);
});
