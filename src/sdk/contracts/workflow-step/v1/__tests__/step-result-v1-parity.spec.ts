import * as fs from 'fs';
import * as path from 'path';
import { describe, expect, it } from 'vitest';

const PACKAGES = path.resolve(__dirname, '../../../../../../..');
const DIRECTORY = 'contracts/workflow-step/v1';

/** The runner of the containers writes a result itself when a bundle gave none, and may not import the SDK. */
describe('the result of a step in the runner of the containers', () => {
  it.each(['step-contract-version.ts', 'step-result-v1.ts'])('has the same %s as the SDK', (file) => {
    const read = (source: string) => fs.readFileSync(path.join(PACKAGES, source, DIRECTORY, file), 'utf-8');
    expect(read('task-container/src')).toBe(read('sdk/src/sdk'));
  });
});
