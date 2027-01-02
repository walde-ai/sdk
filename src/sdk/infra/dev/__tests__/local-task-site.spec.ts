import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { localTaskSite } from '@/sdk/infra/dev/local-task-site';

describe('localTaskSite', () => {
  let cloud: string;

  beforeEach(() => {
    cloud = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-local-task-site-'));
  });

  afterEach(() => {
    fs.rmSync(cloud, { recursive: true, force: true });
  });

  function write(text: string): void {
    fs.mkdirSync(path.join(cloud, '.walde'), { recursive: true });
    fs.writeFileSync(path.join(cloud, '.walde', 'site-url'), text);
  }

  it("is Vite's own address until walde dev wrote the one that Vite printed", () => {
    expect(localTaskSite(cloud).url).toBe('http://localhost:5173');

    write('http://localhost:5174\n');
    expect(localTaskSite(cloud).url).toBe('http://localhost:5174');
  });

  it("is Vite's own address when the file is empty", () => {
    write('');

    expect(localTaskSite(cloud).url).toBe('http://localhost:5173');
  });

  it('does not hide a file that cannot be read', () => {
    fs.mkdirSync(path.join(cloud, '.walde', 'site-url'), { recursive: true });

    expect(() => localTaskSite(cloud)).toThrow('EISDIR');
  });
});
