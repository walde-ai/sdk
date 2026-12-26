import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as path from 'node:path';

import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { CreateLocalEngine } from '@/sdk/domain/ports/out/local-engine';

/** The build puts the engine at `dist/local-engine/`, and this file is compiled to `dist/sdk/infra/dev/workflows/`. */
const BUNDLE_PATH = path.resolve(__dirname, '../../../../local-engine/local-engine.cjs');

export const NO_ENGINE_MESSAGE = 'This copy of @walde.ai/sdk has no workflow engine. Install it again in dev/cloud.';

/**
 * Loads the workflow engine. It is a compiled file of this package with a
 * licence of its own, no entry point of it, and it is read only for a project
 * that declares a workflow. A copy that was built from the public repository
 * does not have it.
 */
export class LocalEngineLoader {
  constructor(private readonly bundlePath: string = BUNDLE_PATH) {}

  /** Whether this copy of the SDK was built with the engine. */
  isInstalled(): boolean {
    return existsSync(this.bundlePath);
  }

  load(): CreateLocalEngine {
    if (!this.isInstalled()) {
      throw new WaldeConfigurationError(NO_ENGINE_MESSAGE, { file: this.bundlePath });
    }
    const loaded = createRequire(__filename)(this.bundlePath) as { readonly createLocalEngine: CreateLocalEngine };
    return loaded.createLocalEngine;
  }
}
