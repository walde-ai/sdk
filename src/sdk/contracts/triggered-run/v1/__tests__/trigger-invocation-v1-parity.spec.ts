import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

const PACKAGES = path.resolve(__dirname, '../../../../../../..');
const FILE = 'contracts/triggered-run/v1/trigger-invocation-v1.ts';

/** The platform, the bundle and the runner of the containers may not import each other, so each has the file. */
describe('the contract of a triggered job', () => {
  it.each(['sdk/src/sdk', 'task-container/src'])('is the same in %s as in the API', (directory) => {
    const read = (source: string) => fs.readFileSync(path.join(PACKAGES, source, FILE), 'utf-8');
    expect(read(directory)).toBe(read('api/src'));
  });
});
