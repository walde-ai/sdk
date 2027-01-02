import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const COUNT_RUNS = `
import { WaldeApi, WaldeUsage } from '${SDK_ENTRY}';
export class CountRuns extends WaldeApi<{ day: string }, unknown> {
  readonly inputSchema = { safeParse: (raw: unknown) => ({ success: true as const, data: raw as { day: string } }) };
  readonly permissions = [WaldeUsage.grant().read()] as const;
  async handler({ day }: { day: string }): Promise<unknown> {
    const page = await this.cloud().usage().runs({ fromDt: day, toDt: day }).resolve();
    return page.isOk() ? page.unwrap() : { error: page.unwrapErr().message };
  }
}`;

describe('WaldeDevServer: the usage of runs', () => {
  let root: string;
  let server: WaldeDevServer | null = null;
  const lines: string[] = [];

  beforeEach(() => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-usage-'));
  });
  afterEach(async () => {
    await server?.stop();
    server = null;
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('has no runs and says so, and refuses what Walde would refuse', async () => {
    const cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    fs.writeFileSync(path.join(cloud, 'src/tasks/count-runs.ts'), COUNT_RUNS);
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
    const countRuns = async (day: string): Promise<unknown> => {
      const response = await fetch(`http://127.0.0.1:${port}/_walde/api/count-runs`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ day }) });
      return ((await response.json()) as { payload: unknown }).payload;
    };

    const today = new Date().toISOString().slice(0, 10);
    expect(await countRuns(today)).toEqual({ fromDt: today, toDt: today, runs: [], nextCursor: '' });
    expect(lines).toContain(`[usage] no runs from ${today} to ${today}: under walde dev, no agent uses the account`);
    expect(await countRuns('yesterday')).toEqual({ error: 'fromDt and toDt must be ISO dates (YYYY-MM-DD)' });
    // The start bundles the whole SDK.
  }, 60_000);
});
