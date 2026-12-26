import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');
const SOUND = '---\nname: refunds\ndescription: How to refund an order.\n---\n\n# Refunds\n';
const WAIT = { timeout: 5_000, interval: 25 };

/** Skills under `walde dev`: the line of each, and a `SKILL.md` broken and corrected without a restart. */
describe('WaldeDevServer: the local skills', () => {
  let root: string;
  let skills: string;
  let server: WaldeDevServer;
  let port: number;
  const lines: string[] = [];
  const errors: string[] = [];
  const skillLines = (): string[] => lines.filter((line) => line.startsWith('Local skill:'));

  const write = (relativePath: string, text: string): void => {
    const filePath = path.join(skills, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
  };

  beforeEach(async () => {
    lines.length = 0;
    errors.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    vi.spyOn(console, 'error').mockImplementation((line: string) => { errors.push(line); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-skills-'));
    const cloud = path.join(root, 'dev/cloud');
    skills = path.join(cloud, 'src/skills');
    fs.mkdirSync(path.join(cloud, 'src/tasks'), { recursive: true });
    write('refunds.ts', `
import { WaldeSkill } from '${SDK_ENTRY}';
export class Refunds extends WaldeSkill {
  readonly files = [{ name: 'policy', text: 'Within 30 days.' }];
}`);
    port = await freePort();
    server = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
    });
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('prints one line per skill, and each mistake and its correction without a restart', async () => {
    write('refunds/SKILL.md', SOUND);
    await server.start();
    expect(skillLines()).toHaveLength(1);
    expect(skillLines()[0]).toMatch(/^Local skill: refunds {2}0 tools, 1 file {2}.*dev\/cloud\/src\/skills\/refunds\.ts$/);

    write('refunds/SKILL.md', SOUND.replace('name: refunds', 'name: refund'));
    await vi.waitFor(() => expect(errors.at(-1)).toContain('dev/cloud/src/skills/refunds/SKILL.md: "name" is "refund"; it must be "refunds"'), WAIT);

    fs.rmSync(path.join(skills, 'refunds/SKILL.md'));
    await vi.waitFor(() => expect(errors.at(-1)).toContain('dev/cloud/src/skills/refunds.ts: skill "refunds" has no instructions.'), WAIT);
    expect(skillLines()).toHaveLength(1);

    write('refunds/SKILL.md', SOUND);
    await vi.waitFor(() => expect(skillLines()).toHaveLength(2), WAIT);
    expect((await fetch(`http://127.0.0.1:${port}/_walde/manifests/user-pools.json`)).status).toBeLessThan(500);
  });

  it('stops the start on a broken skill, and goes on once it is corrected', async () => {
    const started = server.start();
    await vi.waitFor(() => expect(errors).toHaveLength(1), WAIT);
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();

    write('refunds/SKILL.md', SOUND);
    await started;
    expect(skillLines()).toHaveLength(1);
    expect((await fetch(`http://127.0.0.1:${port}/_walde/manifests/user-pools.json`)).status).toBeLessThan(500);
  });

  it('says that connectors do not run locally', async () => {
    write('refunds/SKILL.md', SOUND);
    const connectors = path.join(skills, '../connectors');
    fs.mkdirSync(connectors);
    for (const name of ['stripe', 'github']) {
      fs.writeFileSync(path.join(connectors, `${name}.ts`), 'throw new Error("read by a push only");');
    }
    await server.start();
    expect(lines).toContain('Connectors do not run locally: github, stripe. Test a tool with invokeConnectorTool.');
  });

  it('ends a start that waits when the server is stopped', async () => {
    const started = server.start();
    await vi.waitFor(() => expect(errors).toHaveLength(1), WAIT);
    await server.stop();
    await started;
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });
});
