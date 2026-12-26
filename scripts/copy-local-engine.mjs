#!/usr/bin/env node
// Copies the workflow engine of `walde dev` into the build of the SDK
// (docs/sdk/local-workflows.md, "The bundle"). It is the last part of
// `npm run build`.
//
// The engine is built by packages/local-engine. A checkout of the public
// repository does not have that package, so its SDK is built without an
// engine and says so to a project that declares a workflow. The licence of
// the engine can be missing too. Neither can be published:
// tools/scripts/check-local-engine-bundle.mjs refuses it.
//
// Option (tests): --sdk-root <dir>.
import { copyFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const [option, value] = process.argv.slice(2);
const sdk = option === '--sdk-root' ? resolve(value) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
const built = resolve(sdk, '../local-engine/dist');
const target = join(sdk, 'dist/local-engine');
const files = [
  join(built, 'local-engine.cjs'),
  join(built, 'local-engine-notices.txt'),
  join(sdk, 'LICENSE-local-engine.txt'),
];

// An engine of an earlier build is never left behind.
rmSync(target, { recursive: true, force: true });
if (!existsSync(files[0])) {
  console.warn('copy-local-engine: packages/local-engine is not built, so this SDK has no workflow engine');
} else {
  mkdirSync(target, { recursive: true });
  for (const file of files) {
    if (existsSync(file)) {
      copyFileSync(file, join(target, file.slice(dirname(file).length + 1)));
    } else {
      console.warn(`copy-local-engine: ${file} does not exist, so this SDK cannot be published`);
    }
  }
}
