import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import { createRequire } from 'module';
import os from 'os';
import path from 'path';

import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { BundleTaskInput, BundleBuilderInput, CloudTaskBundle, IBundleBuilder } from '@/sdk/domain/ports/out/bundle-builder';
import { debugLog } from '@/std';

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

/**
 * The source of the entry every bundle is compiled from. It instantiates
 * the Task by its class — the PascalCase form of its file's name, a named
 * export — and wraps it in `createTaskHandler` with the name and the kind
 * the push read, and the project's user pool classes, which the runtime
 * verifies callers against. The handler is the bundle's Lambda handler: one entry
 * serves every trigger the Task declares, because the task runtime routes
 * each event itself.
 */
function buildEntrySource(input: {
  className: string;
  importPath: string;
  sdkNodeModulePath: string;
  taskName: string;
  taskKind: string;
  userPools: readonly { className: string; importPath: string }[];
}): string {
  const relative = input.importPath.startsWith('.') ? input.importPath : `./${input.importPath}`;
  const poolImports = input.userPools.map((pool, index): string => {
    const specifier = pool.importPath.startsWith('.') ? pool.importPath : `./${pool.importPath}`;
    return `import { ${pool.className} as _userPool${index} } from '${specifier}';`;
  });
  const poolRefs = input.userPools.map((_pool, index): string => `_userPool${index}`);
  return [
    `import { ${input.className} } from '${relative}';`,
    ...poolImports,
    `import { createTaskHandler } from '${input.sdkNodeModulePath}';`,
    `const _task = new ${input.className}();`,
    `const _handler = createTaskHandler(_task, { taskName: ${JSON.stringify(input.taskName)}, defaultTaskKind: ${JSON.stringify(input.taskKind)}, userPools: [${poolRefs.join(', ')}] });`,
    'export const handler = async (event: unknown) => _handler.handle(event);',
    '',
  ].join('\n');
}

/**
 * Compiles one self-contained CommonJS bundle per task with esbuild. The
 * bundle is the source artifact the control plane packages into a Lambda:
 * the SDK never builds a ZIP, so the Lambda packaging contract stays out of
 * it.
 */
export class BundleBuilder implements IBundleBuilder {
  async build(input: BundleBuilderInput): Promise<CloudTaskBundle[]> {
    debugLog('BundleBuilder build invoked', {
      siteId: input.siteId,
      inputTaskCount: input.tasks.length,
      inputTasks: input.tasks.map((task) => ({ name: task.name, kind: task.kind, filePath: task.filePath })),
    });
    // The real path: on macOS the temporary directory sits behind the /var
    // symlink, and esbuild resolves an entry's relative imports from its real
    // directory, so a relative import computed from the symlinked path would
    // climb one level short of a task file given by its real path.
    const tmpDir = await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(), 'walde-task-')));
    try {
      const bundles: CloudTaskBundle[] = [];
      for (const task of input.tasks) {
        const bundle = await this.buildOne({ siteId: input.siteId, task, tmpDir, userPoolFilePaths: input.userPoolFilePaths });
        bundles.push(bundle);
      }
      debugLog('BundleBuilder build completed', {
        siteId: input.siteId,
        outputBundleCount: bundles.length,
        outputNames: bundles.map((built) => built.name),
      });
      return bundles;
    } finally {
      await fs.rm(tmpDir, { recursive: true, force: true });
    }
  }

  private async buildOne(input: {
    siteId: string;
    task: BundleTaskInput;
    tmpDir: string;
    userPoolFilePaths: readonly string[];
  }): Promise<CloudTaskBundle> {
    const { task } = input;
    const parsed = path.parse(task.filePath);
    if (parsed.ext !== '.ts') {
      throw new WaldeSystemError('A task file must be a .ts file', undefined, { filePath: task.filePath });
    }
    const name = parsed.name;
    // The push names a task after its file and requires its class to be
    // that name in PascalCase; the entry imports exactly that export.
    const className = kebabToPascal(name);
    // The Lambda is named after the task, not its kind or its trigger, so a
    // live Lambda is updated in place by every later push.
    const lambdaName = `${input.siteId}-${hashHex(name).slice(0, 8)}`;

    const entryPath = path.join(input.tmpDir, `${name}.entry.ts`);
    const outPath = path.join(input.tmpDir, `${name}.bundle.js`);
    const importPath = escapePathForImport(path.relative(path.dirname(entryPath), task.filePath));
    const sdkNodeModulePath = escapePathForImport(resolveSdkNodeModulePath(task.filePath));
    await fs.writeFile(
      entryPath,
      buildEntrySource({
        className,
        importPath,
        sdkNodeModulePath,
        taskName: name,
        taskKind: task.kind,
        // Sorted by pool name, so every bundle of one push imports the pools
        // in the same order and an unchanged task keeps its hash.
        userPools: [...input.userPoolFilePaths]
          .sort((left, right) => path.parse(left).name.localeCompare(path.parse(right).name))
          .map((poolFilePath) => ({
            className: `${kebabToPascal(path.parse(poolFilePath).name)}UserPool`,
            importPath: escapePathForImport(path.relative(path.dirname(entryPath), poolFilePath)),
          })),
      }),
      'utf8',
    );

    const { build } = await import('esbuild');
    await build({
      entryPoints: [entryPath],
      absWorkingDir: path.dirname(task.filePath),
      bundle: true,
      platform: 'node',
      format: 'cjs',
      target: 'node22',
      outfile: outPath,
      external: ['esbuild'],
    });

    const bundle = await fs.readFile(outPath);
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
      name,
      kind: task.kind,
      lambdaName,
      hash,
      bundleBytes: bundle.length,
    });
    return { name, lambdaName, hash, bundle };
  }
}
