import { describe, expect, it } from 'vitest';

import { describeProgramStart, FindProgramStarts } from '@/sdk/domain/interactors/cloud/find-program-starts';
import type { BuiltinImport } from '@/sdk/domain/ports/out/bundle-builder';

const find = (builtinImports: BuiltinImport[], poolTasks = ['convert-image']): string[] =>
  new FindProgramStarts()
    .execute({ bundles: [{ name: 'convert-image', builtinImports }], poolTasks: new Set(poolTasks), projectRootPath: '/work' })
    .map(describeProgramStart);

describe('FindProgramStarts', () => {
  it('names the file of the project', () => {
    expect(find([{ module: 'child_process', filePath: '/work/dev/cloud/src/lib/convert.ts', packageName: '' }])).toEqual([
      'The task "convert-image" runs in a container pool and uses "child_process" in dev/cloud/src/lib/convert.ts. A pool cannot start programs or worker threads; use WaldeRuntime.job if the task needs one.',
    ]);
  });

  it('names a package once, however many of its files import', () => {
    const inPackage = (file: string): BuiltinImport => ({ module: 'worker_threads', filePath: `/work/node_modules/sharp/${file}`, packageName: 'sharp' });
    expect(find([inPackage('a.js'), inPackage('b.js')])).toEqual([expect.stringContaining('uses "worker_threads" in the package "sharp". A pool')]);
  });

  it('leaves out the SDK, the AWS packages and a task outside a pool', () => {
    const of = (packageName: string): BuiltinImport => ({ module: 'child_process', filePath: '/x.js', packageName });
    expect(find([of('@walde.ai/sdk'), of('@aws-sdk/credential-provider-process'), of('@smithy/node-http-handler')])).toEqual([]);
    expect(find([of('sharp')], ['another'])).toEqual([]);
  });
});
