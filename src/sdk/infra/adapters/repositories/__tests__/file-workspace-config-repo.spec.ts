import { describe, it, expect, vi, afterEach } from 'vitest';
import { promises as fs } from 'fs';
import * as os from 'os';
import * as path from 'path';

import { FileWorkspaceConfigRepo } from '../file-workspace-config-repo';
import { ProjectWorkspaceConfig } from '@/sdk/domain/entities';

async function makeTempDir(): Promise<string> {
  return fs.mkdtemp(path.join(os.tmpdir(), 'workspace-config-'));
}

describe('FileWorkspaceConfigRepo content-block removal (issue #1349)', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('saves a walde.json without a content block', async () => {
    const dir = await makeTempDir();
    const repo = new FileWorkspaceConfigRepo();

    await repo.save(
      dir,
      new ProjectWorkspaceConfig('p1', { buildCommand: null, workingDirectory: './dev/ui', distFolder: 'dist' }),
    );

    const raw = JSON.parse(await fs.readFile(path.join(dir, 'walde.json'), 'utf-8'));
    expect(raw.content).toBeUndefined();
    expect(raw.ui).toEqual({ buildCommand: null, workingDirectory: './dev/ui', distFolder: 'dist' });
    expect(raw.projectId).toBe('p1');
  });

  it('loads a content-free walde.json normally', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, 'walde.json'),
      JSON.stringify({
        apiVersion: '2026-04-14',
        projectId: 'p1',
        ui: { buildCommand: 'npm run build', workingDirectory: './dev/ui', distFolder: 'dist' },
      }),
      'utf-8',
    );

    const config = await new FileWorkspaceConfigRepo().load(dir);
    expect(config.projectId).toBe('p1');
    expect(config.ui.distFolder).toBe('dist');
  });

  it('ignores a legacy content block and prints the one-time warning', async () => {
    const dir = await makeTempDir();
    await fs.writeFile(
      path.join(dir, 'walde.json'),
      JSON.stringify({
        apiVersion: '2026-04-14',
        projectId: 'p1',
        ui: { buildCommand: null, workingDirectory: './dev/ui', distFolder: 'dist' },
        content: { contentPath: 'content/content', assetsPath: 'content/assets' },
      }),
      'utf-8',
    );

    const logSpy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const config = await new FileWorkspaceConfigRepo().load(dir);

    expect(config.projectId).toBe('p1');
    const logged = logSpy.mock.calls.map((call) => call.join(' ')).join('\n');
    expect(logged).toContain('no longer part of the workspace');

    // The warning is one-time: a second load of the same legacy file stays silent.
    logSpy.mockClear();
    await new FileWorkspaceConfigRepo().load(dir);
    expect(logSpy.mock.calls.length).toBe(0);
  });

  it('never rewrites a legacy walde.json', async () => {
    const dir = await makeTempDir();
    const configPath = path.join(dir, 'walde.json');
    const legacy = JSON.stringify(
      {
        apiVersion: '2026-04-14',
        projectId: 'p1',
        ui: { buildCommand: null, workingDirectory: './dev/ui', distFolder: 'dist' },
        content: { contentPath: 'content/content', assetsPath: 'content/assets' },
      },
      null,
      2,
    );
    await fs.writeFile(configPath, legacy, 'utf-8');

    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    await new FileWorkspaceConfigRepo().load(dir);

    expect(await fs.readFile(configPath, 'utf-8')).toBe(legacy);
  });
});
