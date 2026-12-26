import path from 'path';

import type { BuiltinImport, CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';

export interface FindProgramStartsInput {
  readonly bundles: readonly Pick<CloudTaskBundle, 'name' | 'builtinImports'>[];
  /** The tasks that run in a container pool; the others may start programs. */
  readonly poolTasks: ReadonlySet<string>;
  /** The directory the findings name their files from. */
  readonly projectRootPath: string;
}

/** One module a task of a container pool imports although a pool refuses what it does. */
export interface ProgramStart {
  readonly taskName: string;
  readonly module: BuiltinImport['module'];
  /** Where it is imported: `in dev/cloud/src/lib/convert.ts`, or `in the package "sharp"`. */
  readonly place: string;
}

/**
 * The packages every bundle holds. The AWS credential code imports
 * `child_process` for a kind of credential a container does not use.
 */
const EXEMPT_PACKAGE_PATTERN = /^(?:@walde\.ai\/sdk$|@aws-sdk\/|@smithy\/)/;

/**
 * Finds the tasks of container pools whose code imports `child_process`,
 * `cluster` or `worker_threads`. An import may never be used, so a finding is
 * a warning. A module named by a computed string is missed; the container
 * still refuses what it does.
 */
export class FindProgramStarts {
  /** The findings, by task, then place, then module; a package is named once however many of its files import. */
  execute(input: FindProgramStartsInput): ProgramStart[] {
    const findings = new Map<string, ProgramStart>();
    for (const bundle of input.bundles.filter((candidate) => input.poolTasks.has(candidate.name))) {
      for (const { module, filePath, packageName } of bundle.builtinImports) {
        if (EXEMPT_PACKAGE_PATTERN.test(packageName)) {
          continue;
        }
        const place = packageName === ''
          ? `in ${path.relative(input.projectRootPath, filePath).split(path.sep).join('/')}`
          : `in the package "${packageName}"`;
        findings.set(JSON.stringify([bundle.name, place, module]), Object.freeze({ taskName: bundle.name, module, place }));
      }
    }
    return [...findings.entries()]
      .sort(([left], [right]) => (left < right ? -1 : left > right ? 1 : 0))
      .map(([, finding]) => finding);
  }
}

/** The warning the push and `walde dev` print for one finding. */
export function describeProgramStart({ taskName, module, place }: ProgramStart): string {
  return `The task "${taskName}" runs in a container pool and uses "${module}" ${place}. A pool cannot start programs or worker threads; use WaldeRuntime.job if the task needs one.`;
}
