import { spawn } from 'child_process';
import { promises as fs, readFileSync } from 'fs';
import { createRequire } from 'module';
import path from 'path';

import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { kebabToPascal } from '@/sdk/domain/entities/store-definition-reader';
import { findCloudPackageDirectory } from '@/sdk/infra/adapters/cloud-package-directory';
import type {
  CloudDescriptorRunInput,
  CloudDescriptorRunOutput,
  CloudTaskSourceFile,
  ICloudDescriptorRunner,
  UnreadCloudDirectory,
} from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * How long the push waits for the project's modules to answer. The push
 * gives the child process sixty seconds: a module that hangs or waits at
 * import must fail the push instead of blocking it.
 */
export const CLOUD_DESCRIPTOR_TIMEOUT_MS = 60_000;

/**
 * The lines of the child's standard error a non-zero exit reports.
 */
const STDERR_TAIL_LINES = 20;

/**
 * How much of the child's standard error is kept while it runs. Only the
 * tail is ever reported; the cap keeps a chatty module from growing the
 * parent's memory for the whole run.
 */
const STDERR_KEPT_BYTES = 256 * 1024;

const TEMP_DIRECTORY_PREFIX = 'walde-cloud-descriptor-';

export interface EsbuildCloudDescriptorRunnerParams {
  /** How long the child process may run before the push kills it. */
  timeoutMs: number;
  /** The Node binary the child runs with: the one executing the push. */
  nodeExecutablePath: string;
  /** The directory each run creates its own temporary directory under; it must exist. */
  temporaryRootDirectory: string;
}

interface ChildOutcome {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stderrTail: string;
  timedOut: boolean;
}

function quote(value: string): string {
  return JSON.stringify(value);
}

/**
 * The generated entry. Every store, user pool and preset file is imported as
 * a module namespace and every task file by the name of its class, and each
 * is loaded on its own so a module that fails to load is reported against
 * its file instead of taking the whole descriptor down. The SDK calls are
 * the validators the push and the run time share. Presets load after the
 * user pool files and before the default pool resolves, so a preset's pool
 * counts toward the project's pools and its API can name it in `auth`; a
 * class a preset lists that a file already declared is counted once, by
 * identity, and keeps that file. Each store, user pool and task name belongs
 * to one file. The descriptor is written to the output file the child
 * receives, and nothing else is printed.
 */
function buildEntrySource(input: {
  sdkEntryPath: string;
  outputPath: string;
  storeFilePaths: readonly string[];
  chartFilePaths: readonly string[];
  ledgerFilePaths: readonly string[];
  fileFilePaths: readonly string[];
  toolFilePaths: readonly string[];
  skillFilePaths: readonly string[];
  feedFilePaths: readonly string[];
  userPoolFilePaths: readonly string[];
  presetFilePaths: readonly string[];
  taskFilePaths: readonly CloudTaskSourceFile[];
}): string {
  const loaders: string[] = [];
  const lines: string[] = [
    `const sdk = require(${quote(input.sdkEntryPath)});`,
    "const fs = require('node:fs');",
    'const output = { stores: [], charts: [], ledgers: [], files: [], tools: [], skills: [], feeds: [], userPools: [], tasks: [], taskFiles: {}, userPoolFiles: {}, storeFiles: {}, presetApis: [], presetUserPools: [], failures: [] };',
    'const loadedChartClasses = [];',
    'const loadedTools = [];',
    'const loadedUserPoolDefs = [];',
    'const seenStoreClasses = new Set();',
    'const seenUserPoolClasses = new Set();',
    'const loadedPresets = [];',
    'let resolvedAuthPools = null;',
    'function report(file, error) {',
    "  output.failures.push({ file, message: error instanceof Error ? error.message : String(error) });",
    '}',
  ];

  input.storeFilePaths.forEach((filePath, index): void => {
    const loader = `loadStore${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const { descriptor, storeClass } = sdk.readStoreModuleWithClass(namespace, ${quote(filePath)});`,
      `    sdk.claimCloudName(output.storeFiles, 'store', descriptor.name, ${quote(filePath)});`,
      '    seenStoreClasses.add(storeClass);',
      '    output.stores.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.chartFilePaths.forEach((filePath, index): void => {
    const loader = `loadChart${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.charts.push(sdk.readChartModule(namespace, ${quote(filePath)}));`,
      "    loadedChartClasses.push(...Object.values(namespace).filter((value) => typeof value === 'function' && value.prototype instanceof sdk.WaldeChartOfAccounts));",
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // Ledgers load after charts: a ledger's chart must be one of the chart
  // classes the project's chart files exported, compared by identity.
  input.ledgerFilePaths.forEach((filePath, index): void => {
    const loader = `loadLedger${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.ledgers.push(sdk.readLedgerModule(namespace, ${quote(filePath)}, loadedChartClasses));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.fileFilePaths.forEach((filePath, index): void => {
    const loader = `loadFiles${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.files.push(sdk.readFilesModule(namespace, ${quote(filePath)}));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.toolFilePaths.forEach((filePath, index): void => {
    const loader = `loadTool${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const descriptor = sdk.readToolsModule(namespace, ${quote(filePath)});`,
      '    loadedTools.push({ toolClass: namespace[descriptor.className], toolName: descriptor.toolName });',
      '    output.tools.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // Skills load after tools: a skill's tools are named by the files of the
  // tool classes it lists, compared by identity.
  input.skillFilePaths.forEach((filePath, index): void => {
    const loader = `loadSkill${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.skills.push(sdk.readSkillsModule(namespace, ${quote(filePath)}, loadedTools));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.userPoolFilePaths.forEach((filePath, index): void => {
    const loader = `loadUserPool${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const definition = new sdk.UserPoolDefinitionReader().fromModule(namespace, ${quote(filePath)});`,
      `    const descriptor = sdk.readUserPoolModule(namespace, ${quote(filePath)});`,
      `    sdk.claimCloudName(output.userPoolFiles, 'user pool', descriptor.name, ${quote(filePath)});`,
      '    seenUserPoolClasses.add(definition.poolClass);',
      '    loadedUserPoolDefs.push(definition);',
      '    output.userPools.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.presetFilePaths.forEach((filePath, index): void => {
    const loader = `loadPreset${index}`;
    const file = quote(filePath);
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${file});`,
      `    const preset = sdk.readPresetModule(namespace, ${file});`,
      '    const auth = preset.presetClass.prototype instanceof sdk.WaldeAuthPreset;',
      '    preset.stores.forEach((storeClass) => {',
      '      if (seenStoreClasses.has(storeClass)) {',
      '        return;',
      '      }',
      `      const descriptor = sdk.readPresetStore(storeClass, ${file});`,
      `      sdk.claimCloudName(output.storeFiles, 'store', descriptor.name, ${file});`,
      '      seenStoreClasses.add(storeClass);',
      '      output.stores.push(descriptor);',
      '    });',
      '    preset.userPools.forEach((poolClass, poolIndex) => {',
      '      if (seenUserPoolClasses.has(poolClass)) {',
      '        return;',
      '      }',
      `      const definition = sdk.readPresetUserPool(poolClass, ${file});`,
      `      sdk.claimCloudName(output.userPoolFiles, 'user pool', definition.name, ${file});`,
      '      seenUserPoolClasses.add(poolClass);',
      '      loadedUserPoolDefs.push(definition);',
      '      output.userPools.push(sdk.userPoolDescriptorOf(definition));',
      `      output.presetUserPools.push({ pool: definition.name, preset: preset.name, presetClassName: preset.exportName, filePath: ${file}, auth, index: poolIndex });`,
      '    });',
      `    loadedPresets.push({ file: ${file}, preset });`,
      '  } catch (error) {',
      `    report(${file}, error);`,
      '  }',
      '}',
    );
  });

  // The default pool rule resolves once every pool is loaded; an API's
  // `auth` is read against the resolved pools.
  loaders.push('resolveAuthPools');
  lines.push(
    'function resolveAuthPools() {',
    '  if (output.failures.length > 0) {',
    '    return;',
    '  }',
    '  try {',
    '    const defaultPoolName = sdk.resolveDefaultUserPool(loadedUserPoolDefs.map((def) => ({',
    '      name: def.name,',
    '      declaredDefault: def.default,',
    '      filePath: output.userPoolFiles[def.name],',
    '    })));',
    '    resolvedAuthPools = loadedUserPoolDefs.map((def) => ({',
    '      name: def.name,',
    '      poolClass: def.poolClass,',
    '      groups: def.groups,',
    '      default: defaultPoolName !== null && def.name === defaultPoolName,',
    '    }));',
    '  } catch {',
    '    resolvedAuthPools = null;',
    '  }',
    '}',
  );

  // A feed's rule names pools too, so feeds load after the pools resolve.
  input.feedFilePaths.forEach((filePath, index): void => {
    const loader = `loadFeed${index}`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    output.feeds.push(sdk.readFeedsModule(namespace, ${quote(filePath)}, resolvedAuthPools));`,
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  input.taskFilePaths.forEach((taskFile, index): void => {
    const loader = `loadTask${index}`;
    const filePath = taskFile.filePath;
    const name = path.parse(filePath).name;
    const className = kebabToPascal(name);
    const missing = `The file does not export a class named "${className}", the PascalCase form of its name.`;
    loaders.push(loader);
    lines.push(
      `function ${loader}() {`,
      '  try {',
      `    const namespace = require(${quote(filePath)});`,
      `    const TaskClass = namespace[${quote(className)}];`,
      "    if (typeof TaskClass !== 'function') {",
      `      throw new Error(${quote(missing)});`,
      '    }',
      `    const instance = new TaskClass();`,
      `    const descriptor = sdk.readTaskDescriptor(instance, { filePath: ${quote(filePath)}, sourceKind: ${quote(taskFile.sourceKind)}, authPools: resolvedAuthPools });`,
      `    sdk.claimCloudName(output.taskFiles, 'task', ${quote(name)}, ${quote(filePath)});`,
      '    output.tasks.push(descriptor);',
      '  } catch (error) {',
      `    report(${quote(filePath)}, error);`,
      '  }',
      '}',
    );
  });

  // A preset's APIs are tasks named `<preset>-<key>`, read from the preset
  // file with the reader the task files use.
  loaders.push('loadPresetApis');
  lines.push(
    'function loadPresetApis() {',
    '  for (const { file, preset } of loadedPresets) {',
    '    for (const api of preset.apis) {',
    '      try {',
    '        const instance = new api.apiClass();',
    "        const descriptor = sdk.readTaskDescriptor(instance, { filePath: file, name: api.name, sourceKind: 'tasks', authPools: resolvedAuthPools });",
    "        sdk.claimCloudName(output.taskFiles, 'task', api.name, file);",
    '        output.tasks.push(descriptor);',
    '        output.presetApis.push({ name: api.name, preset: preset.name, key: api.key, presetClassName: preset.exportName, filePath: file });',
    '      } catch (error) {',
    '        report(file, error);',
    '      }',
    '    }',
    '  }',
    '}',
  );

  for (const loader of loaders) {
    lines.push(`${loader}();`);
  }
  lines.push(`fs.writeFileSync(${quote(input.outputPath)}, JSON.stringify(output), 'utf8');`);
  // A module may leave a timer or a connection open; the descriptor is
  // complete, so the child leaves instead of waiting for it.
  lines.push('process.exit(0);');
  return `${lines.join('\n')}\n`;
}

function tailLines(text: string): string[] {
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && lines[lines.length - 1] === '') {
    lines.pop();
  }
  return lines.slice(-STDERR_TAIL_LINES);
}

/**
 * The cloud package: the nearest ancestor of the stores directory that
 * holds a `package.json`. It is the working directory the descriptor bundle
 * is built in, so the project's modules resolve their dependencies the way
 * their own build does.
 */
function requireCloudPackageDirectory(storesDirectoryPath: string): string {
  const directory = findCloudPackageDirectory(storesDirectoryPath);
  if (directory === null) {
    throw new WaldeConfigurationError(
      `No package.json was found in ${storesDirectoryPath} or in any of its ancestors. The stores directory must live inside the cloud package.`,
      { storesDirectoryPath },
    );
  }
  return directory;
}

function resolveSdkEntryPath(cloudPackageDirectory: string): string {
  try {
    return createRequire(path.join(cloudPackageDirectory, 'package.json')).resolve('@walde.ai/sdk/node');
  } catch {
    throw new WaldeConfigurationError(
      `Cannot resolve @walde.ai/sdk/node from ${cloudPackageDirectory}. ` +
      'Run the cloud package dependency install (for example `npm install` in dev/cloud) before pushing cloud code.',
      { cloudPackageDirectory },
    );
  }
}

/**
 * The SDK function that reads each directory a project may have used for its
 * own helpers before the SDK gave it a meaning. The project's installed SDK
 * may be older than the function.
 */
const DIRECTORY_READERS: Readonly<Record<UnreadCloudDirectory, string>> = Object.freeze({
  tools: 'readToolsModule',
  skills: 'readSkillsModule',
  feeds: 'readFeedsModule',
});

/** The program that writes which of the readers the project's SDK exports. */
function buildReaderProbeSource(sdkEntryPath: string, outputPath: string): string {
  return [
    `const sdk = require(${quote(sdkEntryPath)});`,
    `const exported = ${JSON.stringify(Object.values(DIRECTORY_READERS))}.filter((name) => typeof sdk[name] === 'function');`,
    `require('node:fs').writeFileSync(${quote(outputPath)}, JSON.stringify(exported), 'utf8');`,
    'process.exit(0);',
    '',
  ].join('\n');
}

function runChild(params: {
  nodeExecutablePath: string;
  bundlePath: string;
  outputPath: string;
  cwd: string;
  timeoutMs: number;
}): Promise<ChildOutcome> {
  return new Promise((resolve, reject): void => {
    const child = spawn(
      params.nodeExecutablePath,
      [params.bundlePath, params.outputPath],
      { cwd: params.cwd, stdio: ['ignore', 'ignore', 'pipe'] },
    );
    let stderr = '';
    let timedOut = false;
    // The handle is always cleared when the child closes, so it never keeps
    // the push process alive.
    const timer = setTimeout((): void => {
      timedOut = true;
      child.kill('SIGKILL');
    }, params.timeoutMs);

    child.stderr?.on('data', (chunk: Buffer): void => {
      stderr = `${stderr}${chunk.toString('utf8')}`.slice(-STDERR_KEPT_BYTES);
    });
    child.on('error', (error: Error): void => {
      clearTimeout(timer);
      reject(error);
    });
    child.on('close', (exitCode, signal): void => {
      clearTimeout(timer);
      resolve({ exitCode, signal, stderrTail: tailLines(stderr).join('\n'), timedOut });
    });
  });
}

/** Throws unless the child finished in time and exited with status 0. */
function assertChildSucceeded(outcome: ChildOutcome, timeoutMs: number): void {
  if (outcome.timedOut) {
    throw new WaldeConfigurationError(
      `The cloud code did not finish within ${timeoutMs / 1000} seconds while Walde read its store, user pool and task declarations, so the push stopped it. ` +
      'A module that hangs or waits when it loads blocks every push; move that work inside the handler.',
      { timeoutMs },
    );
  }
  if (outcome.exitCode !== 0) {
    const reason = outcome.exitCode === null ? `was terminated by ${String(outcome.signal)}` : `exited with status ${outcome.exitCode}`;
    const tail = tailLines(outcome.stderrTail);
    const report = tail.length === 0
      ? ''
      : ` Last ${tail.length} line${tail.length === 1 ? '' : 's'} of its error output:\n${tail.join('\n')}`;
    throw new WaldeConfigurationError(
      `The cloud code ${reason} before Walde finished reading its store, user pool and task declarations.${report}`,
      { exitCode: outcome.exitCode, signal: outcome.signal },
    );
  }
}

function parseOutput(outputPath: string, storesDirectoryPath: string): CloudDescriptorRunOutput {
  let parsed: unknown;
  try {
    parsed = JSON.parse(readFileSync(outputPath, 'utf8'));
  } catch {
    throw new WaldeSystemError(
      'The cloud code exited without writing the descriptor, so its store, user pool and task declarations could not be read.',
      undefined,
      { storesDirectoryPath },
    );
  }

  const candidate = parsed as Partial<CloudDescriptorRunOutput>;
  if (!Array.isArray(candidate.stores) || !Array.isArray(candidate.userPools) || !Array.isArray(candidate.tasks)
    || candidate.taskFiles === null || typeof candidate.taskFiles !== 'object'
    || candidate.userPoolFiles === null || typeof candidate.userPoolFiles !== 'object'
    || !Array.isArray(candidate.failures)) {
    throw new WaldeSystemError('The descriptor the cloud code wrote is not shaped as a descriptor', undefined, {
      storesDirectoryPath,
    });
  }
  return {
    stores: candidate.stores,
    charts: Array.isArray(candidate.charts) ? candidate.charts : [],
    ledgers: Array.isArray(candidate.ledgers) ? candidate.ledgers : [],
    files: Array.isArray(candidate.files) ? candidate.files : [],
    tools: Array.isArray(candidate.tools) ? candidate.tools : [],
    skills: Array.isArray(candidate.skills) ? candidate.skills : [],
    feeds: Array.isArray(candidate.feeds) ? candidate.feeds : [],
    userPools: candidate.userPools,
    tasks: candidate.tasks,
    taskFiles: candidate.taskFiles as Record<string, string>,
    userPoolFiles: candidate.userPoolFiles as Record<string, string>,
    storeFiles: (candidate.storeFiles ?? {}) as Record<string, string>,
    presetApis: Array.isArray(candidate.presetApis) ? candidate.presetApis : [],
    presetUserPools: Array.isArray(candidate.presetUserPools) ? candidate.presetUserPools : [],
    failures: candidate.failures,
  };
}

/**
 * `EsbuildCloudDescriptorRunner` evaluates the project's store and task
 * modules once and reports what they declare. It owns the generated
 * entry, the esbuild call, the child process and its timeout.
 *
 * The evaluation runs where user code already runs — the CLI on a
 * developer's machine, the tenant's deploy task, the Coder's container — so
 * it adds no principal and no credential. What changes is when top-level
 * code runs, so it is isolated: the bundle runs in a child process started
 * with the executing Node binary, the child receives the path of an output
 * file, and the parent waits a bounded time. A timeout kills the child and
 * fails the push; a non-zero exit fails it with the tail of the child's
 * standard error; what the child prints is ignored.
 */
export class EsbuildCloudDescriptorRunner implements ICloudDescriptorRunner {
  constructor(private readonly params: EsbuildCloudDescriptorRunnerParams) {}

  async run(input: CloudDescriptorRunInput): Promise<CloudDescriptorRunOutput> {
    const cloudPackageDirectory = requireCloudPackageDirectory(input.storesDirectoryPath);
    const sdkEntryPath = resolveSdkEntryPath(cloudPackageDirectory);
    const tempDirectory = await fs.mkdtemp(path.join(this.params.temporaryRootDirectory, TEMP_DIRECTORY_PREFIX));
    try {
      const entryPath = path.join(tempDirectory, 'walde-cloud-descriptor.entry.js');
      const bundlePath = path.join(tempDirectory, 'walde-cloud-descriptor.bundle.js');
      const outputPath = path.join(tempDirectory, 'walde-cloud-descriptor.output.json');
      const unreadDirectories = await this.findUnreadDirectories(input, { sdkEntryPath, cloudPackageDirectory, tempDirectory });
      await fs.writeFile(entryPath, buildEntrySource({
        sdkEntryPath,
        outputPath,
        storeFilePaths: input.storeFilePaths,
        chartFilePaths: input.chartFilePaths ?? [],
        ledgerFilePaths: input.ledgerFilePaths ?? [],
        fileFilePaths: input.fileFilePaths ?? [],
        toolFilePaths: unreadDirectories.includes('tools') ? [] : input.toolFilePaths ?? [],
        skillFilePaths: unreadDirectories.includes('skills') ? [] : input.skillFilePaths ?? [],
        feedFilePaths: unreadDirectories.includes('feeds') ? [] : input.feedFilePaths ?? [],
        userPoolFilePaths: input.userPoolFilePaths,
        presetFilePaths: input.presetFilePaths ?? [],
        taskFilePaths: input.taskFilePaths,
      }), 'utf8');

      const { build } = await import('esbuild');
      try {
        await build({
          entryPoints: [entryPath],
          absWorkingDir: cloudPackageDirectory,
          bundle: true,
          platform: 'node',
          format: 'cjs',
          target: 'node22',
          outfile: bundlePath,
          external: ['esbuild'],
          // Two files may declare one class name, a tool and a task of one
          // operation for example; the readers compare the name as written.
          keepNames: true,
        });
      } catch (error) {
        throw new WaldeConfigurationError(
          `The cloud code could not be compiled to read its store, user pool and task declarations. ${error instanceof Error ? error.message : String(error)}`,
          { cause: error },
        );
      }

      const outcome = await runChild({
        nodeExecutablePath: this.params.nodeExecutablePath,
        bundlePath,
        outputPath,
        cwd: cloudPackageDirectory,
        timeoutMs: this.params.timeoutMs,
      });

      assertChildSucceeded(outcome, this.params.timeoutMs);

      return { ...parseOutput(outputPath, input.storesDirectoryPath), unreadDirectories };
    } finally {
      await fs.rm(tempDirectory, { recursive: true, force: true });
    }
  }

  /**
   * The directories the project has and its SDK exports no reader for. They
   * are left out before the bundle is built: until the project updates its
   * SDK their files are its own, and one that does not compile into the
   * bundle must not fail the push. A project without them runs no probe.
   */
  private async findUnreadDirectories(
    input: CloudDescriptorRunInput,
    paths: { sdkEntryPath: string; cloudPackageDirectory: string; tempDirectory: string },
  ): Promise<UnreadCloudDirectory[]> {
    const present: UnreadCloudDirectory[] = [];
    if ((input.toolFilePaths ?? []).length > 0) {
      present.push('tools');
    }
    if ((input.skillFilePaths ?? []).length > 0 || (input.skillFolders ?? []).length > 0) {
      present.push('skills');
    }
    if ((input.feedFilePaths ?? []).length > 0) {
      present.push('feeds');
    }
    if (present.length === 0) {
      return [];
    }
    const probePath = path.join(paths.tempDirectory, 'walde-sdk-readers.js');
    const outputPath = path.join(paths.tempDirectory, 'walde-sdk-readers.output.json');
    await fs.writeFile(probePath, buildReaderProbeSource(paths.sdkEntryPath, outputPath), 'utf8');
    const outcome = await runChild({
      nodeExecutablePath: this.params.nodeExecutablePath,
      bundlePath: probePath,
      outputPath,
      cwd: paths.cloudPackageDirectory,
      timeoutMs: this.params.timeoutMs,
    });
    assertChildSucceeded(outcome, this.params.timeoutMs);
    const exported = JSON.parse(await fs.readFile(outputPath, 'utf8')) as string[];
    const unread = present.filter((directory) => !exported.includes(DIRECTORY_READERS[directory]));
    if (unread.includes('feeds')) {
      await this.assertNoFeedDeclared(input.feedFilePaths ?? []);
    }
    return unread;
  }

  /**
   * A manifest without feeds asks the platform to remove the site's, so a
   * directory that declares one is refused instead of left out.
   */
  private async assertNoFeedDeclared(feedFilePaths: readonly string[]): Promise<void> {
    for (const filePath of feedFilePaths) {
      if (/\bWaldeFeed\b/.test(await fs.readFile(filePath, 'utf8'))) {
        throw new WaldeConfigurationError(
          `The file "${filePath}" declares a feed, and the @walde.ai/sdk installed in dev/cloud does not support feeds. Update the package and push again.`,
          { file: filePath },
        );
      }
    }
  }
}
