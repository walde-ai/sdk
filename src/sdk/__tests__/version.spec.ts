import * as fs from 'fs';
import * as path from 'path';

import { describe, expect, it } from 'vitest';

import { WALDE_SDK_VERSION } from '@/sdk/version';

/**
 * release-please bumps `version.ts` beside `package.json` (an `extra-files`
 * entry of release-please-config.json), and the dev publish of the pipeline
 * stamps both; the two never disagree in a commit or a published package.
 */
describe('WALDE_SDK_VERSION', () => {
  it('equals the version of the package.json', () => {
    const pkg = JSON.parse(fs.readFileSync(path.join(__dirname, '../../../package.json'), 'utf8')) as { version: string };
    expect(WALDE_SDK_VERSION).toBe(pkg.version);
  });
});
