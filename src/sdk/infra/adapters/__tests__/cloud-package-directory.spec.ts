import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { findCloudPackageDirectory } from '@/sdk/infra/adapters/cloud-package-directory';

const TEMP_ROOTS: string[] = [];

function tempRoot(): string {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'walde-cloud-package-directory-spec-')));
  TEMP_ROOTS.push(root);
  return root;
}

afterEach(() => {
  while (TEMP_ROOTS.length > 0) {
    const dir = TEMP_ROOTS.pop();
    if (dir) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  }
});

describe('findCloudPackageDirectory', () => {
  it('answers the nearest ancestor holding a package.json', () => {
    const root = tempRoot();
    fs.writeFileSync(path.join(root, 'package.json'), '{}', 'utf8');
    const cloud = path.join(root, 'dev/cloud');
    fs.mkdirSync(path.join(cloud, 'src/apis'), { recursive: true });
    fs.writeFileSync(path.join(cloud, 'package.json'), '{}', 'utf8');

    expect(findCloudPackageDirectory(path.join(cloud, 'src/apis'))).toBe(cloud);
    expect(findCloudPackageDirectory(cloud)).toBe(cloud);
    expect(findCloudPackageDirectory(path.join(root, 'dev'))).toBe(root);
  });

  it('answers null when no ancestor holds a package.json', () => {
    // A directory that does not exist below the file-system root: the walk
    // climbs to the root and finds no package.json on the way.
    const root = path.parse(os.tmpdir()).root;
    if (fs.existsSync(path.join(root, 'package.json'))) {
      return;
    }
    const missing = path.join(root, `walde-no-such-directory-${process.pid}`, 'src', 'apis');
    expect(findCloudPackageDirectory(missing)).toBeNull();
  });
});
