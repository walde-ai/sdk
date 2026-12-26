import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import * as path from 'node:path';

import { afterAll, describe, expect, it } from 'vitest';

import { LocalEngineLoader } from '../local-engine-loader';

const folder = mkdtempSync(path.join(tmpdir(), 'local-engine-loader-'));
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe('LocalEngineLoader', () => {
  it('loads the factory of the bundle', () => {
    const bundle = path.join(folder, 'local-engine.cjs');
    writeFileSync(bundle, "exports.createLocalEngine = () => 'an engine';");

    expect(new LocalEngineLoader(bundle).load()({} as never)).toBe('an engine');
  });

  it('says that the copy has no engine, and what to do', () => {
    expect(() => new LocalEngineLoader(path.join(folder, 'missing.cjs')).load()).toThrow(
      'This copy of @walde.ai/sdk has no workflow engine. Install it again in dev/cloud.',
    );
  });
});
