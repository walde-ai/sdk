import { createHash } from 'crypto';
import { createRequire } from 'module';
import { realpathSync } from 'fs';
import path from 'path';
import { performance } from 'perf_hooks';

import type { Metafile, Plugin } from 'esbuild';

import { FEED_GATE_TASK_KIND, FEED_GATE_TASK_NAME } from '@/sdk/domain/entities/feed-gate';
import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { BundleTaskInput, BundleBuilderInput, CloudTaskBundle, IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import { findCloudPackageDirectory } from '@/sdk/infra/adapters/cloud-package-directory';
import { debugLog } from '@/std';
import { taskLambdaName } from '@/sdk/infra/adapters/task-lambda-name';

/**
 * How many tasks one esbuild call bundles. Every entry of a call holds its
 * module graph in the one esbuild service process: ten entries peaked at
 * 848 MB, twenty at 1.7 GB (see docs/meta/lambda-bundling.md).
 */
export const MAX_BUNDLE_ENTRY_POINTS_PER_BUILD = 10;

/**
 * The most raw JavaScript one shared Lambda holds, 50 MiB: below both limits
 * AWS puts on a function's code uploaded directly, 50 MB compressed and
 * 250 MB uncompressed.
 */
export const SHARED_BUNDLE_MAX_BYTES = 50 * 1024 * 1024;

/** The esbuild plugin that serves each task's entry from memory. */
const TASK_ENTRY_PLUGIN_NAME = 'walde-task-entries';
/** The namespace of the virtual entries; a bundle comments its entry `walde-task-entry:<task>`. */
const TASK_ENTRY_NAMESPACE = 'walde-task-entry';
const TASK_ENTRY_PREFIX = `${TASK_ENTRY_NAMESPACE}:`;
/** A metafile input that is no file: `walde-task-entry:<task>`, `(disabled):<path>`. Two characters, so a drive letter is a path. */
const NAMESPACED_INPUT_PATTERN = /^(?:\(disabled\)|[A-Za-z][\w-]+):/;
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

/** The real directory of the SDK package an entry imports. */
function sdkPackageDirectoryOf(sdkNodeModulePath: string): string {
  const entryDirectory = path.dirname(realpathSync(sdkNodeModulePath));
  return findCloudPackageDirectory(entryDirectory) ?? entryDirectory;
}

/** The files as absolute paths, sorted by name, so every bundle of one push imports them in one order. */
function sortedByFileName(filePaths: readonly string[]): string[] {
  return filePaths
    .map((filePath) => path.resolve(filePath))
    .sort((left, right) => path.parse(left).name.localeCompare(path.parse(right).name));
}

/** The class each user pool file exports, `<Stem>UserPool`, with the path it is imported from. */
function userPoolImportsOf(userPoolFilePaths: readonly string[]): { className: string; importPath: string }[] {
  return sortedByFileName(userPoolFilePaths).map((poolFilePath) => ({
    className: `${kebabToPascal(path.parse(poolFilePath).name)}UserPool`,
    importPath: escapePathForImport(poolFilePath),
  }));
}

/** What a bundle's entry wraps: the class a task file exports, or one API of a preset. */
type EntryTaskSource =
  | { readonly kind: 'file'; readonly className: string; readonly importPath: string }
  | { readonly kind: 'preset'; readonly presetIndex: number; readonly preset: string; readonly key: string };

/** The imports every entry shares, the pools' and the presets', and the expression of the project's user pool classes. */
function commonImportsOf(input: {
  userPools: readonly { className: string; importPath: string }[];
  presetImportPaths: readonly string[];
}): { poolImports: string[]; presetImports: string[]; userPoolsExpression: string } {
  const poolImports = input.userPools.map((pool, index): string =>
    `import { ${pool.className} as _userPool${index} } from ${JSON.stringify(pool.importPath)};`,
  );
  const presetImports = input.presetImportPaths.map((importPath, index): string =>
    `import * as _presetModule${index} from ${JSON.stringify(importPath)};`,
  );
  const poolRefs = input.userPools.map((_pool, index): string => `_userPool${index}`);
  const presetRefs = input.presetImportPaths.map((_importPath, index): string => `_presetModule${index}`);
  const userPoolsExpression = presetRefs.length > 0
    ? `collectProjectUserPools([${poolRefs.join(', ')}], [${presetRefs.join(', ')}])`
    : `[${poolRefs.join(', ')}]`;
  return { poolImports, presetImports, userPoolsExpression };
}

/** The class of a preset API, found by the preset's name and the key. */
function presetClassExpression(source: Extract<EntryTaskSource, { kind: 'preset' }>): string {
  return `presetApiClass(_presetModule${source.presetIndex}, ${JSON.stringify(source.preset)}, ${JSON.stringify(source.key)})`;
}

/**
 * The source of the entry of a task's own Lambda. It instantiates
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
  const { poolImports, presetImports, userPoolsExpression } = commonImportsOf(input);
  const sdkNames = ['createTaskHandler'];
  if (input.presetImportPaths.length > 0) {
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
    : `const _task = new (${presetClassExpression(input.task)})();`;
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

/** One task of a shared Lambda's entry. */
interface SharedEntryTask {
  readonly name: string;
  readonly kind: string;
  readonly routeName: string;
  readonly source: EntryTaskSource;
}

/**
 * The source of the entry of a shared Lambda. It imports what every entry
 * imports, the pools and the presets, and lists its tasks in name order. Each
 * task's module is behind a dynamic import, which esbuild turns into a lazy
 * call in the same file, so it is evaluated at the task's first request.
 */
function buildSharedEntrySource(input: {
  tasks: readonly SharedEntryTask[];
  sdkNodeModulePath: string;
  userPools: readonly { className: string; importPath: string }[];
  presetImportPaths: readonly string[];
}): string {
  const { poolImports, presetImports, userPoolsExpression } = commonImportsOf(input);
  const sdkNames = ['createSharedTaskHandler'];
  if (input.presetImportPaths.length > 0) {
    sdkNames.push('collectProjectUserPools');
  }
  if (input.tasks.some((task) => task.source.kind === 'preset')) {
    sdkNames.push('presetApiClass');
  }
  const construction = (source: EntryTaskSource): string => (source.kind === 'file'
    ? `new (await import(${JSON.stringify(source.importPath)})).${source.className}()`
    : `new (${presetClassExpression(source)})()`);
  return [
    ...poolImports,
    ...presetImports,
    `import { ${sdkNames.join(', ')} } from ${JSON.stringify(input.sdkNodeModulePath)};`,
    'const _handler = createSharedTaskHandler({',
    '  tasks: [',
    ...input.tasks.map((task) =>
      `    { name: ${JSON.stringify(task.name)}, kind: ${JSON.stringify(task.kind)}, routeName: ${JSON.stringify(task.routeName)}, load: async () => ${construction(task.source)} },`),
    '  ],',
    `  userPools: ${userPoolsExpression},`,
    '});',
    'export const handler = async (event: unknown) => _handler.handle(event);',
    '',
  ].join('\n');
}

/**
 * The source of the gate's entry: every feed class and every user pool
 * class of the project, handed to `createFeedGateHandler`. The imports are
 * absolute and sorted, as a task's are, so an unchanged project keeps the
 * gate's hash.
 */
function buildFeedGateEntrySource(input: {
  sdkNodeModulePath: string;
  feeds: readonly { className: string; importPath: string }[];
  userPools: readonly { className: string; importPath: string }[];
  presetImportPaths: readonly string[];
}): string {
  const { poolImports, presetImports, userPoolsExpression } = commonImportsOf(input);
  const feedRefs = input.feeds.map((_feed, index): string => `_feed${index}`);
  return [
    ...input.feeds.map((feed, index): string => `import { ${feed.className} as _feed${index} } from ${JSON.stringify(feed.importPath)};`),
    ...poolImports,
    ...presetImports,
    `import { ${['createFeedGateHandler', ...(input.presetImportPaths.length > 0 ? ['collectProjectUserPools'] : [])].join(', ')} } from ${JSON.stringify(input.sdkNodeModulePath)};`,
    `const _handler = createFeedGateHandler({ feeds: [${feedRefs.join(', ')}], userPools: ${userPoolsExpression} });`,
    'export const handler = async (event: unknown) => _handler.handle(event);',
    '',
  ].join('\n');
}

/** One entry of a build: a task's own Lambda, or a Lambda several tasks share. */
interface PreparedEntry {
  /** The entry's name in the build and in the bundle's comments: the task's, or `shared-lambdas/<lambdaName>`. */
  key: string;
  lambdaName: string;
  shared: boolean;
  tasks: readonly { name: string; kind: BundleTaskInput['kind'] | typeof FEED_GATE_TASK_KIND; filePath: string }[];
  /** The files every task of the entry imports: the pools and the presets. */
  commonFilePaths: readonly string[];
  resolveDir: string;
  entrySource: string;
  /** The real directory of the SDK package the entry imports. */
  sdkPackageDirectory: string;
}

/**
 * The project's files behind one output of a build, read from esbuild's
 * metafile. A file whose code was all removed contributes no bytes and is
 * left out, as are files under a `node_modules` directory and files of the
 * SDK's own package, which a linked installation resolves elsewhere. Inputs
 * esbuild makes up, such as the generated entry, carry a namespace before
 * their path.
 */
function sourceFilePathsOf(
  output: Metafile['outputs'][string],
  absWorkingDir: string,
  sdkPackageDirectory: string,
  /** The inputs to keep; every one when omitted. */
  reachable?: ReadonlySet<string>,
): string[] {
  return Object.entries(output.inputs)
    .filter(([inputPath, { bytesInOutput }]) => bytesInOutput > 0 && !NAMESPACED_INPUT_PATTERN.test(inputPath))
    .filter(([inputPath]) => reachable === undefined || reachable.has(inputPath))
    .map(([inputPath]) => path.resolve(absWorkingDir, inputPath))
    .filter((filePath) => !filePath.split(path.sep).includes('node_modules'))
    .map((filePath) => realpathSync(filePath))
    .filter((filePath) => !filePath.startsWith(`${sdkPackageDirectory}${path.sep}`))
    .sort();
}

/**
 * The inputs of a build the given files import, directly or not, themselves
 * included: what one task of a shared bundle is made of, which the bundle's
 * own list of inputs does not tell.
 */
function inputsReachableFrom(filePaths: readonly string[], metafile: Metafile, absWorkingDir: string): ReadonlySet<string> {
  const roots = new Set(filePaths.map((filePath) => realpathSync(filePath)));
  const pending = Object.keys(metafile.inputs)
    .filter((inputPath) => !NAMESPACED_INPUT_PATTERN.test(inputPath) && roots.has(realpathSync(path.resolve(absWorkingDir, inputPath))));
  const reachable = new Set(pending);
  for (let inputPath = pending.pop(); inputPath !== undefined; inputPath = pending.pop()) {
    for (const imported of metafile.inputs[inputPath]?.imports ?? []) {
      if (imported.external !== true && !reachable.has(imported.path)) {
        reachable.add(imported.path);
        pending.push(imported.path);
      }
    }
  }
  return reachable;
}

function chunk<T>(items: readonly T[], size: number): T[][] {
  const chunks: T[][] = [];
  for (let index = 0; index < items.length; index += size) {
    chunks.push(items.slice(index, index + size));
  }
  return chunks;
}

/**
 * The plugin that answers each entry from memory: the entry point
 * `walde-task-entry:<key>` resolves into the `walde-task-entry` namespace
 * under its key, a task's name or `shared-lambdas/<lambdaName>`, and loads as the generated source with its
 * `resolveDir` at the task file's directory. No entry file is written, so no
 * temporary path reaches the bundle's comments.
 */
function taskEntriesPlugin(entries: ReadonlyMap<string, PreparedEntry>): Plugin {
  return {
    name: TASK_ENTRY_PLUGIN_NAME,
    setup(pluginBuild): void {
      pluginBuild.onResolve({ filter: /^walde-task-entry:/ }, (args) => ({
        path: args.path.slice(TASK_ENTRY_PREFIX.length),
        namespace: TASK_ENTRY_NAMESPACE,
      }));
      pluginBuild.onLoad({ filter: /.*/, namespace: TASK_ENTRY_NAMESPACE }, (args) => {
        const entry = entries.get(args.path);
        if (!entry) {
          return { errors: [{ text: `No entry named "${args.path}" is part of this build` }] };
        }
        return { contents: entry.entrySource, loader: 'ts', resolveDir: entry.resolveDir };
      });
    },
  };
}

/**
 * Compiles one self-contained CommonJS bundle per Lambda with esbuild: one
 * per task, or one for all tasks of a shared Lambda, which then holds the SDK
 * and the common libraries once, and one
 * for the gate when the project has a feed. The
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
    const entries = this.prepareEntries(input);
    if (entries.length === 0) {
      debugLog('BundleBuilder build completed', {
        siteId: input.siteId,
        outputBundleCount: 0,
        outputNames: [],
        durationMs: Math.round(performance.now() - startedAt),
        buildCalls: 0,
      });
      return [];
    }

    // The cloud package of the first task, or of the feeds when there is none: module comments read relative to
    // it (`src/apis/<task>.ts`, `node_modules/...`). Without a package.json
    // above it, the task file's directory, the directory every build used
    // before.
    const firstTaskDirectory = path.dirname(path.resolve((input.tasks[0] ?? entries[0].tasks[0]).filePath));
    const absWorkingDir = findCloudPackageDirectory(firstTaskDirectory) ?? firstTaskDirectory;
    const outdir = path.join(absWorkingDir, SCRATCH_OUTDIR_NAME);

    const { build } = await import('esbuild');
    const bundlesByTask = new Map<string, CloudTaskBundle>();
    const batches = chunk(entries, this.maxEntryPointsPerBuild);
    for (const batch of batches) {
      const result = await build({
        entryPoints: batch.map((entry) => ({ in: `${TASK_ENTRY_PREFIX}${entry.key}`, out: entry.key })),
        plugins: [taskEntriesPlugin(new Map(batch.map((entry) => [entry.key, entry])))],
        absWorkingDir,
        bundle: true,
        platform: 'node',
        format: 'cjs',
        target: 'node22',
        outdir,
        write: false,
        metafile: true,
        external: ['esbuild'],
        // Two modules of a bundle may declare one class name; each class keeps
        // the name it was written with, which the runtime reads.
        keepNames: true,
      });
      for (const entry of batch) {
        const expectedPath = path.join(outdir, `${entry.key}.js`);
        const output = result.outputFiles.find((file) => path.resolve(file.path) === expectedPath);
        const described = Object.entries(result.metafile.outputs)
          .find(([outputPath]) => path.resolve(absWorkingDir, outputPath) === expectedPath);
        if (!output || !described) {
          throw new WaldeSystemError('esbuild produced no bundle for a task', undefined, {
            taskName: entry.tasks.map((task) => task.name).join(', '),
            filePath: entry.tasks[0].filePath,
          });
        }
        // The esbuild output is a single self-contained CommonJS JavaScript
        // file, the source artifact alone: the control plane packages it into
        // the Lambda's ZIP, so the deploy target's contract stays out of the
        // SDK.
        const bundle = output.contents;
        if (entry.shared && bundle.length > SHARED_BUNDLE_MAX_BYTES) {
          throw sharedBundleTooLarge(entry, bundle.length);
        }
        const hash = bundleHash(bundle);
        debugLog('BundleBuilder produced bundle', {
          siteId: input.siteId,
          names: entry.tasks.map((task) => task.name),
          lambdaName: entry.lambdaName,
          shared: entry.shared,
          hash,
          bundleBytes: bundle.length,
        });
        for (const task of entry.tasks) {
          const reachable = entry.shared
            ? inputsReachableFrom([task.filePath, ...entry.commonFilePaths], result.metafile, absWorkingDir)
            : undefined;
          bundlesByTask.set(task.name, {
            name: task.name,
            lambdaName: entry.lambdaName,
            hash,
            bundle,
            sharedLambda: entry.shared,
            sourceFilePaths: sourceFilePathsOf(described[1], absWorkingDir, entry.sdkPackageDirectory, reachable),
          });
        }
      }
    }

    const gate = bundlesByTask.get(FEED_GATE_TASK_NAME);
    const bundles = [...input.tasks.map((task) => bundlesByTask.get(taskNameOf(task))!), ...(gate === undefined ? [] : [gate])];
    debugLog('BundleBuilder build completed', {
      siteId: input.siteId,
      outputBundleCount: entries.length,
      outputNames: bundles.map((built) => built.name),
      durationMs: Math.round(performance.now() - startedAt),
      buildCalls: batches.length,
    });
    return bundles;
  }

  /** One entry per Lambda: the tasks with one of their own in the order given, then the shared ones, then the gate of the feeds. */
  private prepareEntries(input: BundleBuilderInput): PreparedEntry[] {
    const sharedLambdas = input.sharedLambdas ?? [];
    const sharing = new Set(sharedLambdas.flatMap((lambda) => lambda.tasks));
    const presetFilePaths = input.presetFilePaths ?? [];
    const dedicated = input.tasks
      .filter((task) => !sharing.has(taskNameOf(task)))
      .map((task) => this.prepareEntry([task], input.userPoolFilePaths, presetFilePaths, taskLambdaName(input.siteId, taskNameOf(task)), false));
    const shared = sharedLambdas.map((lambda) => {
      const tasks = [...lambda.tasks].sort().map((name) => {
        const task = input.tasks.find((candidate) => taskNameOf(candidate) === name);
        if (task === undefined) {
          throw new WaldeSystemError('A shared Lambda names a task the push does not hold', undefined, { taskName: name, lambdaName: lambda.lambdaName });
        }
        return task;
      });
      return this.prepareEntry(tasks, input.userPoolFilePaths, presetFilePaths, lambda.lambdaName, true);
    });
    const feedFilePaths = input.feedFilePaths ?? [];
    const gate = feedFilePaths.length === 0
      ? []
      : [this.prepareFeedGate(input.siteId, feedFilePaths, input.userPoolFilePaths, presetFilePaths)];
    return [...dedicated, ...shared, ...gate];
  }

  /** The gate has no file of its own: its entry resolves its modules from the feeds directory. */
  private prepareFeedGate(
    siteId: string,
    feedFilePaths: readonly string[],
    userPoolFilePaths: readonly string[],
    presetFilePaths: readonly string[],
  ): PreparedEntry {
    const feedPaths = sortedByFileName(feedFilePaths);
    const presetPaths = sortedByFileName(presetFilePaths);
    const [filePath] = feedPaths;
    const sdkNodeModulePath = escapePathForImport(resolveSdkNodeModulePath(filePath));
    return {
      key: FEED_GATE_TASK_NAME,
      lambdaName: taskLambdaName(siteId, FEED_GATE_TASK_NAME),
      shared: false,
      tasks: [{ name: FEED_GATE_TASK_NAME, kind: FEED_GATE_TASK_KIND, filePath }],
      commonFilePaths: [...sortedByFileName(userPoolFilePaths), ...presetPaths],
      resolveDir: path.dirname(filePath),
      entrySource: buildFeedGateEntrySource({
        sdkNodeModulePath,
        feeds: feedPaths.map((feedFilePath) => ({
          className: kebabToPascal(path.parse(feedFilePath).name),
          importPath: escapePathForImport(feedFilePath),
        })),
        userPools: userPoolImportsOf(userPoolFilePaths),
        presetImportPaths: presetPaths.map(escapePathForImport),
      }),
      sdkPackageDirectory: sdkPackageDirectoryOf(sdkNodeModulePath),
    };
  }

  private prepareEntry(
    tasks: readonly BundleTaskInput[],
    userPoolFilePaths: readonly string[],
    presetFilePaths: readonly string[],
    lambdaName: string,
    shared: boolean,
  ): PreparedEntry {
    for (const task of tasks) {
      if (path.parse(task.filePath).ext !== '.ts') {
        throw new WaldeSystemError('A task file must be a .ts file', undefined, { filePath: task.filePath });
      }
    }
    const sdkNodeModulePath = escapePathForImport(resolveSdkNodeModulePath(tasks[0].filePath));
    // Sorted by preset name, so every bundle of one push imports the presets
    // in the same order and an unchanged task keeps its hash.
    const presetPaths = sortedByFileName(presetFilePaths);
    const entryTasks = tasks.map((task): SharedEntryTask & { filePath: string } => {
      const name = taskNameOf(task);
      const filePath = path.resolve(task.filePath);
      const described = { name, kind: task.kind, routeName: task.routeName ?? name, filePath };
      if (task.presetApi === undefined) {
        // The push names a task after its file and requires its class to be
        // that name in PascalCase; the entry imports exactly that export.
        return { ...described, source: { kind: 'file', className: kebabToPascal(name), importPath: escapePathForImport(filePath) } };
      }
      let presetIndex = presetPaths.indexOf(filePath);
      if (presetIndex === -1) {
        presetPaths.push(filePath);
        presetIndex = presetPaths.length - 1;
      }
      return { ...described, source: { kind: 'preset', presetIndex, preset: task.presetApi.preset, key: task.presetApi.key } };
    });
    const common = {
      sdkNodeModulePath,
      userPools: userPoolImportsOf(userPoolFilePaths),
      presetImportPaths: presetPaths.map(escapePathForImport),
    };
    const [first] = entryTasks;
    return {
      key: shared ? `shared-lambdas/${lambdaName}` : first.name,
      lambdaName,
      shared,
      tasks: tasks.map((task, index) => ({ name: entryTasks[index].name, kind: task.kind, filePath: entryTasks[index].filePath })),
      commonFilePaths: [...sortedByFileName(userPoolFilePaths), ...presetPaths],
      resolveDir: path.dirname(first.filePath),
      entrySource: shared
        ? buildSharedEntrySource({ ...common, tasks: entryTasks })
        : buildEntrySource({ ...common, task: first.source, taskName: first.name, taskKind: first.kind }),
      sdkPackageDirectory: sdkPackageDirectoryOf(sdkNodeModulePath),
    };
  }
}

/** A task file's task is named after its file; a preset API after the preset and its key, which the descriptor read. */
function taskNameOf(task: BundleTaskInput): string {
  return task.presetApi === undefined ? path.parse(task.filePath).name : task.name;
}

function sharedBundleTooLarge(entry: PreparedEntry, bytes: number): WaldeConfigurationError {
  const names = entry.tasks.map((task) => task.name);
  return new WaldeConfigurationError(
    `The shared Lambda of ${names.join(', ')} would hold ${(bytes / (1024 * 1024)).toFixed(1)} MB of code; a shared Lambda holds at most ${SHARED_BUNDLE_MAX_BYTES / (1024 * 1024)} MB. Split the runtime in two, or give the largest task a dedicated runtime.`,
    { tasks: names, bytes },
  );
}
