import * as path from 'path';

import { Result, err, ok } from '@/std';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

const CLOUD_PACKAGE_RELATIVE_PATH = 'dev/cloud/package.json';
export const ZOD_VERSION_RANGE = '^4';

/**
 * Ensures the `zod` dependency is present in the project's
 * `dev/cloud/package.json`, adding it when absent without touching any other
 * entry. Necessary so a scaffold against a pre-existing project still
 * produces a cloud package whose schema-first contracts install and
 * type-check. A missing file is left alone: this never creates the cloud
 * package itself (the project template owns that file).
 */
export async function ensureZodDependency(
  scaffoldingRepo: IScaffoldingRepo,
  targetPath: string,
): Promise<Result<void, string>> {
  try {
    const packagePath = path.join(targetPath, CLOUD_PACKAGE_RELATIVE_PATH);

    if (!(await scaffoldingRepo.fileExists(packagePath))) {
      return ok(undefined);
    }

    const raw = await scaffoldingRepo.readFile(packagePath);
    let parsed: { dependencies?: Record<string, string> };
    try {
      parsed = JSON.parse(raw) as { dependencies?: Record<string, string> };
    } catch {
      return err(`Failed to parse ${CLOUD_PACKAGE_RELATIVE_PATH} as JSON; cannot ensure the zod dependency.`);
    }

    const dependencies = parsed.dependencies ?? {};
    if (dependencies['zod'] !== undefined) {
      return ok(undefined);
    }

    parsed.dependencies = { ...dependencies, zod: ZOD_VERSION_RANGE };
    await scaffoldingRepo.writeFile(packagePath, JSON.stringify(parsed, null, 2));
    return ok(undefined);
  } catch (error) {
    return err(error instanceof Error ? error.message : 'Failed to ensure the zod dependency');
  }
}
