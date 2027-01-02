import { describe, expect, it, vi } from 'vitest';

import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';
import { bundleContentsOf } from '@/sdk/domain/ports/out/__tests__/bundle-contents-of';
import { FindUndeclaredEnvironmentReads, type EnvironmentDeclarer } from '../cloud/find-undeclared-environment-reads';

const DECLARERS: EnvironmentDeclarer[] = [
  { name: 'get-plan', environment: [{ name: 'EODHD_API_TOKEN', kind: 'secret' }, { name: 'ECB_URL', kind: 'variable' }] },
  { name: 'get-rates', environment: [] },
  { name: 'user-pool:customers', environment: [{ name: 'GOOGLE_SECRET', kind: 'secret' }] },
];

/** Runs the finder over the files given; every task named is built from all of them, unless `bundleText` says what its output holds. */
async function find(files: Record<string, string>, options: { tasks?: string[]; bundleText?: string; sharedLambda?: boolean; workflowTasks?: string[]; jobTasks?: string[] } = {}) {
  const readFile = vi.fn(async (filePath: string): Promise<string> => {
    const name = filePath.slice('/project/'.length);
    if (files[name] === undefined) {
      throw new Error(`ENOENT: ${filePath}`);
    }
    return files[name];
  });
  const reads = await new FindUndeclaredEnvironmentReads({ readFile } as unknown as IScaffoldingRepo).execute({
    bundles: (options.tasks ?? ['get-rates']).map((name) => ({
      name,
      bundle: bundleContentsOf(options.bundleText ?? Object.values(files).join('\n')),
      sharedLambda: options.sharedLambda ?? false,
      sourceFilePaths: Object.keys(files).map((file) => `/project/${file}`),
    })),
    declarers: DECLARERS,
    projectRootPath: '/project',
    workflowTasks: new Set(options.workflowTasks),
    jobTasks: new Set(options.jobTasks),
  });
  return { reads, readFile };
}

/** `kind name line` of each finding in one file, for the task that declares nothing. */
async function scan(source: string): Promise<string[]> {
  return (await find({ 'a.ts': source })).reads.map((read) => `${read.kind} ${read.computed ? '(computed)' : read.name} ${read.line}`);
}

describe('FindUndeclaredEnvironmentReads', () => {
  it.each([
    ['the client called in place', "const t = MakeWaldeCloud().secret('EODHD_API_TOKEN');", ['secret EODHD_API_TOKEN 1']],
    ['a client with options', "MakeWaldeCloud({ a: (1), b: ')' }).variable(\"ECB_URL\");", ['variable ECB_URL 1']],
    ['an identifier', "const cloud = MakeWaldeCloud();\nawait cloud.load();\ncloud.secret('EODHD_API_TOKEN');", ['secret EODHD_API_TOKEN 3']],
    ['a typed identifier, called before its text is reached', "function f() { return cloud?.variable(`ECB_URL`); }\nconst cloud: WaldeCloud = MakeWaldeCloud();", ['variable ECB_URL 1']],
    ['an identifier assigned later', "let cloud: WaldeCloud | undefined;\ncloud = sdk.MakeWaldeCloud();\ncloud!.secret('GOOGLE_SECRET');", ['secret GOOGLE_SECRET 3']],
    ['a call over several lines', "MakeWaldeCloud()\n  // the token\n  .secret(\n    /* of the provider */\n    'EODHD_API_TOKEN',\n  );", ['secret EODHD_API_TOKEN 3']],
    ['computed names', "const cloud = MakeWaldeCloud();\ncloud.secret(name);\ncloud.variable('ECB_' + 'URL');\ncloud.secret(`EODHD_${kind}`);", ['secret (computed) 2', 'variable (computed) 3', 'secret (computed) 4']],
    ['a call inside a template', "const url = `${{ a: 1 }.a}/${MakeWaldeCloud().variable('ECB_URL')}`;", ['variable ECB_URL 1']],
    ['process.env of a variable', "const a = process.env.ECB_URL;\nconst b = process.env['ECB_URL'];\nconst c = process?.env?.ECB_URL;", ['variable ECB_URL 1', 'variable ECB_URL 2', 'variable ECB_URL 3']],
    ['code after a regular expression with quotes', "const quoted = /['\"/*]/.test(x);\nMakeWaldeCloud().secret('EODHD_API_TOKEN');", ['secret EODHD_API_TOKEN 2']],
    ['code after a division', "const half = a / 2; const b = c / d;\nMakeWaldeCloud().secret('EODHD_API_TOKEN');", ['secret EODHD_API_TOKEN 2']],
  ])('finds %s', async (_label, source, expected) => {
    expect(await scan(source)).toEqual(expected);
  });

  it.each([
    ['a line comment', "// MakeWaldeCloud().secret('EODHD_API_TOKEN')"],
    ['a block comment', "/*\n * MakeWaldeCloud().secret('EODHD_API_TOKEN')\n * process.env.ECB_URL\n */"],
    ['the text of a string', "const help = \"MakeWaldeCloud().secret('EODHD_API_TOKEN')\"; const more = `process.env.ECB_URL`;"],
    ['a declaration', "readonly environment = { EODHD_API_TOKEN: WaldeEnv.secret(), ECB_URL: WaldeEnv.variable() };"],
    ['another object with the same methods', "vault.secret('EODHD_API_TOKEN'); this.cloud.secret('EODHD_API_TOKEN');"],
    ['what a client answered', "const token = MakeWaldeCloud().store(Leads);\ntoken.secret('EODHD_API_TOKEN');"],
    ['a name nobody declares', "MakeWaldeCloud().secret('UNKNOWN'); process.env.AWS_REGION;"],
    ['a secret in process.env, where it never is', "process.env.EODHD_API_TOKEN;"],
    ['a computed key of process.env', "process.env[name];"],
    ['a write of process.env', "process.env.ECB_URL = 'x'; process.env['ECB_URL'] = 'y';"],
  ])('leaves out %s', async (_label, source) => {
    expect(await scan(source)).toEqual([]);
  });

  it('reports a shared helper for the task that does not declare the entry, sorted by task, file and line, reading each file once', async () => {
    const helper = "\nexport const token = () => MakeWaldeCloud().secret('EODHD_API_TOKEN');\nexport const google = () => MakeWaldeCloud().secret('GOOGLE_SECRET');";
    const { reads, readFile } = await find(
      { 'dev/cloud/src/lib/rates.ts': helper, 'dev/cloud/src/apis/a.ts': 'process.env.ECB_URL' },
      { tasks: ['get-rates', 'get-plan'] },
    );

    expect(reads).toEqual([
      { taskName: 'get-plan', kind: 'secret', name: 'GOOGLE_SECRET', computed: false, filePath: 'dev/cloud/src/lib/rates.ts', line: 3, sharedRuntime: false, runByWorkflow: false, runsAsJob: false },
      { taskName: 'get-rates', kind: 'variable', name: 'ECB_URL', computed: false, filePath: 'dev/cloud/src/apis/a.ts', line: 1, sharedRuntime: false, runByWorkflow: false, runsAsJob: false },
      { taskName: 'get-rates', kind: 'secret', name: 'EODHD_API_TOKEN', computed: false, filePath: 'dev/cloud/src/lib/rates.ts', line: 2, sharedRuntime: false, runByWorkflow: false, runsAsJob: false },
      { taskName: 'get-rates', kind: 'secret', name: 'GOOGLE_SECRET', computed: false, filePath: 'dev/cloud/src/lib/rates.ts', line: 3, sharedRuntime: false, runByWorkflow: false, runsAsJob: false },
    ]);
    expect(readFile).toHaveBeenCalledTimes(2);
  });

  it('marks a read of a task that shares a Lambda', async () => {
    const { reads } = await find({ 'a.ts': "MakeWaldeCloud().secret('EODHD_API_TOKEN');" }, { sharedLambda: true });
    expect(reads.map((read) => read.sharedRuntime)).toEqual([true]);
  });

  it('marks the reads of a task that a workflow runs', async () => {
    const { reads } = await find({ 'a.ts': "MakeWaldeCloud().secret('EODHD_API_TOKEN');" }, { tasks: ['get-rates', 'classify'], workflowTasks: ['classify'] });
    expect(reads.map((read) => [read.taskName, read.runByWorkflow])).toEqual([['classify', true], ['get-rates', false]]);
  });

  it('marks the reads of a job', async () => {
    const { reads } = await find({ 'a.ts': "MakeWaldeCloud().secret('EODHD_API_TOKEN');" }, { tasks: ['get-rates', 'nightly'], jobTasks: ['nightly'] });
    expect(reads.map((read) => [read.taskName, read.runsAsJob])).toEqual([['get-rates', false], ['nightly', true]]);
  });

  it('drops a literal read esbuild removed from the bundle', async () => {
    const files = { 'a.ts': "export const unused = () => MakeWaldeCloud().secret('EODHD_API_TOKEN');" };
    expect((await find(files, { bundleText: 'module.exports = {};' })).reads).toEqual([]);
  });

  it('rejects when a file cannot be read', async () => {
    const finder = new FindUndeclaredEnvironmentReads({ readFile: async () => { throw new Error('EACCES'); } } as unknown as IScaffoldingRepo);
    await expect(finder.execute({
      bundles: [{ name: 'get-rates', bundle: bundleContentsOf(''), sharedLambda: false, sourceFilePaths: ['/project/a.ts'] }], declarers: DECLARERS, projectRootPath: '/project',
    })).rejects.toThrow('EACCES');
  });
});
