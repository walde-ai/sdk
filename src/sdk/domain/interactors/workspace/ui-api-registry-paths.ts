import * as path from 'path';

/** The UI's type registry, auto-included through the UI tsconfig's `typeRoots` and `types`. */
export const UI_API_REGISTRY_RELATIVE_PATH = 'dev/ui/types/walde-cloud-api/index.d.ts';

/** The cloud sources every import of the UI registry points into. */
export const CLOUD_SOURCES_RELATIVE_PATH = 'dev/cloud/src';

/**
 * The module prefix every import of the UI registry starts with to reach the
 * cloud sources: `../../../cloud/src`. It is derived from the two paths above,
 * so the task, user pool, preset API and file store renderers cannot disagree,
 * and a move of either file moves the prefix with it. A prefix that does not
 * resolve types every import as `any`, silently, under the UI's skipLibCheck.
 */
export const UI_REGISTRY_CLOUD_IMPORT_PREFIX = path.posix.relative(
  path.posix.dirname(UI_API_REGISTRY_RELATIVE_PATH),
  CLOUD_SOURCES_RELATIVE_PATH,
);

/**
 * The prefix earlier SDK releases wrote for task, user pool and preset API
 * imports. It resolves to `dev/ui/cloud/src`, which does not exist.
 */
const LEGACY_UI_REGISTRY_CLOUD_IMPORT_PREFIX = '../../cloud/src';

const LEGACY_IMPORT_PATTERN = new RegExp(
  `(from\\s+['"])${LEGACY_UI_REGISTRY_CLOUD_IMPORT_PREFIX.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/`,
  'g',
);

/**
 * Rewrites every import of the UI registry that uses the legacy prefix to the
 * prefix that resolves, leaving every other line untouched, so a workspace an
 * earlier release scaffolded is repaired by the next `walde dev`, push or
 * scaffold that writes the registry.
 */
export function repairUiRegistryCloudImports(content: string): string {
  return content.replace(LEGACY_IMPORT_PATTERN, `$1${UI_REGISTRY_CLOUD_IMPORT_PREFIX}/`);
}
