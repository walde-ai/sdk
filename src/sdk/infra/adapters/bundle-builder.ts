import { createHash } from 'crypto';
import { createRequire } from 'module';
import path from 'path';
import { performance } from 'perf_hooks';

import type { Plugin } from 'esbuild';

import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { BundleTaskInput, BundleBuilderInput, CloudTaskBundle, IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import { findCloudPackageDirectory } from '@/sdk/infra/adapters/cloud-package-directory';
import { debugLog } from '@/std';

/**
 * How many tasks one esbuild call bundles. Every entry of a call holds its
 * module graph in the one esbuild service process: ten entries peaked at
 * 848 MB, twenty at 1.7 GB (see docs/meta/lambda-bundling.md).
 */
export const MAX_BUNDLE_ENTRY_POINTS_PER_BUILD = 10;

/** The esbuild plugin that serves each task's entry from memory. */
const TASK_ENTRY_PLUGIN_NAME = 'walde-task-entries';
/** The namespace of the virtual entries; a bundle comments its entry `walde-task-entry:<task>`. */
const TASK_ENTRY_NAMESPACE = 'walde-task-entry';
const TASK_ENTRY_PREFIX = `${TASK_ENTRY_NAMESPACE}:`;
/**
 * The directory esbuild names its outputs under. With `write: false` it is
 * never created; it only keys the output files.
 */
const SCRATCH_OUTDIR_NAME = '.walde-push-bundles';

export interface BundleBuilderParams {
  /** How many tasks one esbuild call bundles; the calls run one after another. */
  maxEntryPointsPerBuild: number;
}

function kebabToPascal(name: string): string {
  return name
    .split('-')
    .map(part => part.length > 0 ? part[0].toUpperCase() + part.slice(1) : '')
    .join('');
}

function hashHex(value: string): string {
  return createHash('sha256').update(value).digest('hex');
}

function bundleHash(bundle: Uint8Array): string {
  return `sha256:${createHash('sha256').update(bundle).digest('hex')}`;
}

function escapePathForImport(filePath: string): string {
  return filePath.split(path.sep).join(path.posix.sep);
}

function resolveSdkNodeModulePath(fromFilePath: string): string {
  try {
    return createRequire(fromFilePath).resolve('@walde.ai/sdk/node');
  } catch {
    throw new WaldeConfigurationError(
      `Cannot resolve @walde.ai/sdk/node from ${fromFilePath}. ` +
      'Run the cloud package dependency install (e.g. `npm install` in dev/cloud) before pushing cloud code.',
      { filePath: fromFilePath }
    );
  }
}

/** What a bundle's entry wraps: the class a task file exports, or one API of a preset. */
type EntryTaskSource =
  | { readonly kind: 'file'; readonly className: string; readonly importPath: string }
  | { readonly kind: 'preset'; readonly presetIndex: number; readonly preset: string; readonly key: string };

/**
 * The source of the entry every bundle is compiled from. It instantiates
 * the Task by its class — the PascalCase form of its file's name, a named
 * export, or for a preset API `PresetClass.apis[key]`, found at cold start
 * by the preset's name and the key — and wraps it in `createTaskHandler`
 * with the name and the kind the push read, and the project's user pool
 * classes, which the runtime verifies callers against: the pool files', then
 * the presets', each class once. The handler is the bundle's Lambda handler:
 * one entry serves every trigger the Task declares, because the task runtime
 * routes each event itself. Every import is an absolute path in posix
 * separators, so the entry resolves the same modules wherever esbuild loads
 * it from. A project without presets gets the entry it always got, so its
 * bundles keep their hashes.
 */
function buildEntrySource(input: {
  task: EntryTaskSource;
  sdkNodeModulePath: string;
  taskName: string;
  taskKind: string;
  userPools: readonly { className: string; importPath: string }[];
  presetImportPaths: readonly string[];
}): string {
  const poolImports = input.userPools.map((pool, index): string =>
    `import { ${pool.className} as _userPool${index} } from ${JSON.stringify(pool.importPath)};`,
  );
  const presetImports = input.presetImportPaths.map((importPath, index): string =>
    `import * as _presetModule${index} from ${JSON.stringify(importPath)};`,
  );
  const poolRefs = input.userPools.map((_pool, index): string => `_userPool${index}`);
  const presetRefs = input.presetImportPaths.map((_importPath, index): string => `_presetModule${index}`);
  const sdkNames = ['createTaskHandler'];
  if (presetRefs.length > 0) {
    sdkNames.push('collectProjectUserPools');
  }
  if (input.task.kind === 'preset') {
    sdkNames.push('presetApiClass');
  }
  const taskImport = input.task.kind === 'file'
    ? [`import { ${input.task.className} } from ${JSON.stringify(input.task.importPath)};`]
    : [];
  const taskConstruction = input.task.kind === 'file'
    ? `const _task = new ${input.task.className}();`
    : `const _task = new (presetApiClass(_presetModule${input.task.presetIndex}, ${JSON.stringify(input.task.preset)}, ${JSON.stringify(input.task.key)}))();`;
  const userPoolsExpression = presetRefs.length > 0
    ? `collectProjectUserPools([${poolRefs.join(', ')}], [${presetRefs.join(', ')}])`
    : `[${poolRefs.join(', ')}]`;
  return [
    ...taskImport,
    ...poolImports,
    ...presetImports,
    `import { ${sdkNames.join(', ')} } from ${JSON.stringify(input.sdkNodeModulePath)};`,
    taskConstruction,
    `const _handler = createTaskHandler(_task, { taskName: ${JSON.stringify(input.taskName)}, defaultTaskKind: ${JSON.stringify(input.taskKind)}, userPools: ${userPoolsExpression} });`,
    'export const handler = async (event: unknown) => _handler.handle(event);',
    '',
  ].join('\n');
}

interface PreparedTask {
  name: string;
  lambdaName: string;
  kind: BundleTaskInput['kind'];
  filePath: string;
  resolveDir: string;
  entrySource: string;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * The plugin that answers each task's entry from memory: the entry point
 * `walde-task-entry:<task>` resolves into the `walde-task-entry` namespace
 * under the task's name, and loads as the generated source with its
 * `resolveDir` at the task file's directory. No entry file is written, so no
 * temporary path reaches the bundle's comments.
 */
function taskEntriesPlugin(tasks: ReadonlyMap<string, PreparedTask>): Plugin {
  return {
    name: TASK_ENTRY_PLUGIN_NAME,
    setup(pluginBuild): void {
      pluginBuild.onResolve({ filter: /^walde-task-entry:/ }, (args) => ({
        path: args.path.slice(TASK_ENTRY_PREFIX.length),
        namespace: TASK_ENTRY_NAMESPACE,
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: TASK_ENTRY_NAMESPACE }, (args) => {
        const task = tasks.get(args.path);
        if (!task) {
          return { errors: [{ text: `No task named "${args.path}" is part of this build` }] };
        }
        return { contents: task.entrySource, loader: 'ts', resolveDir: task.resolveDir };
      });
    },
  };
}

/**
 * Compiles one self-contained CommonJS bundle per task with esbuild. The
 * bundle is the source artifact the control plane packages into a Lambda:
 * the SDK never builds a ZIP, so the Lambda packaging contract stays out of
 * it.
 *
 * The tasks of a push build together, at most `maxEntryPointsPerBuild`
 * entries per `esbuild.build` call and the calls one after another, so the
 * SDK's module graph is parsed once per call instead of once per task. A
 * task's output does not depend on which entries share its call. Each entry
 * is virtual (see `taskEntriesPlugin`) and the working directory is the
 * cloud package, so a bundle's bytes depend only on its sources and on where
 * each module sits relative to the cloud package: an unchanged task keeps
 * its hash from push to push.
 */
export class BundleBuilder implements IBundleBuilder {
  private readonly maxEntryPointsPerBuild: number;

  constructor(params: BundleBuilderParams = { maxEntryPointsPerBuild: MAX_BUNDLE_ENTRY_POINTS_PER_BUILD }) {
    if (!Number.isInteger(params.maxEntryPointsPerBuild) || params.maxEntryPointsPerBuild < 1) {
      throw new WaldeSystemError('maxEntryPointsPerBuild must be a positive integer', undefined, {
        maxEntryPointsPerBuild: params.maxEntryPointsPerBuild,
      });
    }
    this.maxEntryPointsPerBuild = params.maxEntryPointsPerBuild;
  }

  async build(input: BundleBuilderInput): Promise<CloudTaskBundle[]> {
    debugLog('BundleBuilder build invoked', {
      siteId: input.siteId,
      inputTaskCount: input.tasks.length,
      inputTasks: input.tasks.map((task) => ({ name: task.name, kind: task.kind, filePath: task.filePath })),
    });
    const startedAt = performance.now();
    // Every task is validated before the first esbuild call, so a push with
    // one broken task builds nothing.
    const prepared = input.tasks.map((task) => this.prepare(input.siteId, task, input.userPoolFilePaths, input.presetFilePaths ?? []));
    if (prepared.length === 0) {
      debugLog('BundleBuilder build completed', {
        siteId: input.siteId,
        outputBundleCount: 0,
        outputNames: [],
        durationMs: Math.round(performance.now() - startedAt),
        buildCalls: 0,
      });
      return [];
    }

    // The cloud package of the first task: module comments read relative to
    // it (`src/apis/<task>.ts`, `node_modules/...`). Without a package.json
    // above it, the task file's directory, the directory every build used
    // before.
    const firstTaskDirectory = path.dirname(prepared[0].filePath);
    const absWorkingDir = findCloudPackageDirectory(firstTaskDirectory) ?? firstTaskDirectory;
    const outdir = path.join(absWorkingDir, SCRATCH_OUTDIR_NAME);

    const { build } = await import('esbuild');
    const outputs = new Map<string, Uint8Array>();
    const batches = chunk(prepared, this.maxEntryPointsPerBuild);
    for (const batch of batches) {
      const result = await build({
        entryPoints: batch.map((task) => ({ in: `${TASK_ENTRY_PREFIX}${task.name}`, out: task.name })),
        plugins: [taskEntriesPlugin(new Map(batch.map((task) => [task.name, task])))],
        absWorkingDir,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        outdir,
        write: false,
        external: ['esbuild'],
      });
      for (const task of batch) {
        const expectedPath = path.join(outdir, `${task.name}.js`);
        const output = result.outputFiles.find((file) => path.resolve(file.path) === expectedPath);
        if (!output) {
          throw new WaldeSystemError('esbuild produced no bundle for a task', undefined, {
            taskName: task.name,
            filePath: task.filePath,
          });
        }
        outputs.set(task.name, output.contents);
      }
    }

    const bundles = prepared.map((task): CloudTaskBundle => {
      const bundle = outputs.get(task.name) as Uint8Array;
      // The esbuild output is a single self-contained CommonJS JavaScript
      // file (bundle: true, format: cjs, target: node22, external esbuild).
      // This mirrors how the control plane builds its own Lambdas
      // (packages/api/build-lambdas.js → dist/lambdas/<name>/index.js), which
      // the CDK then deploys via `lambda.Code.fromAsset(...)`. The task deploy
      // follows the same split: the SDK only produces the source artifact
      // (this JS file), and the control-plane Lambda manager packages it into
      // the Lambda `ZipFile` shape just-in-time. The SDK MUST NOT package a
      // ZIP itself: doing so would leak the Lambda deploy-target contract
      // into the SDK and couple the source artifact to a specific runtime
      // packaging.
      const hash = bundleHash(bundle);
      debugLog('BundleBuilder produced bundle', {
        siteId: input.siteId,
        filePath: task.filePath,
        name: task.name,
        kind: task.kind,
        lambdaName: task.lambdaName,
        hash,
        bundleBytes: bundle.length,
      });
      return { name: task.name, lambdaName: task.lambdaName, hash, bundle };
    });
    debugLog('BundleBuilder build completed', {
      siteId: input.siteId,
      outputBundleCount: bundles.length,
      outputNames: bundles.map((built) => built.name),
      durationMs: Math.round(performance.now() - startedAt),
      buildCalls: batches.length,
    });
    return bundles;
  }

  private prepare(
    siteId: string,
    task: BundleTaskInput,
    userPoolFilePaths: readonly string[],
    presetFilePaths: readonly string[],
  ): PreparedTask {
    const parsed = path.parse(task.filePath);
    if (parsed.ext !== '.ts') {
      throw new WaldeSystemError('A task file must be a .ts file', undefined, { filePath: task.filePath });
    }
    // A task file's task is named after its file; a preset API after the
    // preset and its key, `<preset>-<key>`, which the descriptor read.
    const name = task.presetApi === undefined ? parsed.name : task.name;
    // The Lambda is named after the task, not its kind, its trigger or its
    // file, so a live Lambda is updated in place by every later push.
    const lambdaName = `${siteId}-${hashHex(name).slice(0, 8)}`;
    const sdkNodeModulePath = escapePathForImport(resolveSdkNodeModulePath(task.filePath));
    const filePath = path.resolve(task.filePath);
    // Sorted by preset name, so every bundle of one push imports the presets
    // in the same order and an unchanged task keeps its hash.
    const presetPaths = [...presetFilePaths]
      .map((presetFilePath) => path.resolve(presetFilePath))
      .sort((left, right) => path.parse(left).name.localeCompare(path.parse(right).name));
    let source: EntryTaskSource;
    if (task.presetApi === undefined) {
      // The push names a task after its file and requires its class to be
      // that name in PascalCase; the entry imports exactly that export.
      source = { kind: 'file', className: kebabToPascal(name), importPath: escapePathForImport(filePath) };
    } else {
      let presetIndex = presetPaths.indexOf(filePath);
      if (presetIndex === -1) {
        presetPaths.push(filePath);
        presetIndex = presetPaths.length - 1;
      }
      source = { kind: 'preset', presetIndex, preset: task.presetApi.preset, key: task.presetApi.key };
    }
    const entrySource = buildEntrySource({
      task: source,
      sdkNodeModulePath,
      taskName: name,
      taskKind: task.kind,
      // Sorted by pool name, so every bundle of one push imports the pools
      // in the same order and an unchanged task keeps its hash.
      userPools: [...userPoolFilePaths]
        .sort((left, right) => path.parse(left).name.localeCompare(path.parse(right).name))
        .map((poolFilePath) => ({
          className: `${kebabToPascal(path.parse(poolFilePath).name)}UserPool`,
          importPath: escapePathForImport(path.resolve(poolFilePath)),
        })),
      presetImportPaths: presetPaths.map(escapePathForImport),
    });
    return { name, lambdaName, kind: task.kind, filePath, resolveDir: path.dirname(filePath), entrySource };
  }
}
