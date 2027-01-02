import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { FileSystemLocalFilesReader } from '@/sdk/infra/adapters/filesystem/file-system-local-files-reader';

/** Runs around the moment in which the reader opens a file that it has listed. */
const moment = vi.hoisted(() => ({ before: () => {}, after: () => {} }));

vi.mock('fs/promises', async (importOriginal) => {
  const original = await importOriginal<typeof import('fs/promises')>();
  return {
    ...original,
    open: async (...args: Parameters<typeof original.open>) => {
      moment.before();
      const handle = await original.open(...args);
      moment.after();
      return handle;
    },
  };
});

let workspace: string;
let dist: string;

beforeEach(() => {
  workspace = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-ui-reader-'));
  dist = path.join(workspace, 'dist');
  fs.mkdirSync(path.join(workspace, 'shared'));
  fs.mkdirSync(path.join(workspace, '.secrets'));
  fs.mkdirSync(dist);
  fs.writeFileSync(path.join(workspace, 'shared/logo.svg'), 'logo');
  fs.writeFileSync(path.join(workspace, '.secrets/logo.svg'), 'SECRET');
});

afterEach(() => {
  moment.before = () => {};
  moment.after = () => {};
  fs.rmSync(workspace, { recursive: true, force: true });
});

function swap(name: string, target: string): void {
  fs.renameSync(path.join(workspace, name), path.join(workspace, 'aside'));
  fs.symlinkSync(target, path.join(workspace, name));
}

function swapBack(name: string): void {
  fs.rmSync(path.join(workspace, name));
  fs.renameSync(path.join(workspace, 'aside'), path.join(workspace, name));
}

describe('what changes between the listing and the reading of the built UI folder', () => {
  it('cannot repoint a link that was judged', async () => {
    fs.symlinkSync('../shared/logo.svg', path.join(dist, 'logo.svg'));
    moment.before = () => {
      fs.rmSync(path.join(dist, 'logo.svg'));
      fs.symlinkSync('../.secrets/logo.svg', path.join(dist, 'logo.svg'));
    };
    const { files } = await new FileSystemLocalFilesReader(workspace).readFolder(dist);
    expect(files.map(({ path: name, content }) => [name, String(content)])).toEqual([['logo.svg', 'logo']]);
  });

  it.each([
    ['the target of a link', 'shared/logo.svg', '../.secrets/logo.svg'],
    ['the folder of the target', 'shared', '.secrets'],
  ])('fails when %s becomes a link, also for a moment only', async (_name, swapped, target) => {
    fs.symlinkSync('../shared/logo.svg', path.join(dist, 'logo.svg'));
    const reader = new FileSystemLocalFilesReader(workspace);

    moment.before = () => swap(swapped, target);
    await expect(reader.readFolder(dist)).rejects.toThrow('logo.svg in the built UI folder changed while');
    swapBack(swapped);

    moment.after = () => swapBack(swapped);
    await expect(reader.readFolder(dist)).rejects.toThrow('logo.svg in the built UI folder changed while');
  });

  it('fails when a file of the folder itself becomes a link', async () => {
    fs.writeFileSync(path.join(dist, 'logo.svg'), 'logo');
    moment.before = () => swap('dist/logo.svg', '../.secrets/logo.svg');
    await expect(new FileSystemLocalFilesReader(workspace).readFolder(dist)).rejects.toThrow('logo.svg in the built UI folder changed while');
  });
});
