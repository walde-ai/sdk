import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import { EsbuildCloudDescriptorRunner } from '@/sdk/infra/adapters/esbuild-cloud-descriptor-runner';

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const TEMP_ROOTS: string[] = [];

interface ScaffoldedCloudPackage {
  rootDir: string;
  storesDir: string;
  apisDir: string;
  tasksDir: string;
  file(relativePath: string): string;
}

/**
 * A realistic cloud package: a package.json, a `node_modules/@walde.ai/sdk`
 * link to the locally built SDK, and the given source files. The runner
 * resolves the SDK from the package the way a real `dev/cloud` does, and
 * the module identity it shares with the store and task files is what makes
 * `instanceof WaldeStore` and the trigger brand hold inside the bundle.
 */
function scaffoldCloudPackage(files: Record<string, string>): ScaffoldedCloudPackage {
  const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-descriptor-spec-'));
  TEMP_ROOTS.push(rootDir);
  const storesDir = path.join(rootDir, 'src/stores');
  const apisDir = path.join(rootDir, 'src/apis');
  const tasksDir = path.join(rootDir, 'src/tasks');
  fs.mkdirSync(storesDir, { recursive: true });
  fs.mkdirSync(apisDir, { recursive: true });
  fs.mkdirSync(tasksDir, { recursive: true });
  fs.mkdirSync(path.join(rootDir, 'node_modules/@walde.ai'), { recursive: true });
  fs.symlinkSync(SDK_PACKAGE_ROOT, path.join(rootDir, 'node_modules/@walde.ai/sdk'), 'dir');
  fs.writeFileSync(path.join(rootDir, 'package.json'), JSON.stringify({ name: 'cloud', private: true }), 'utf-8');
  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(rootDir, relativePath);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, content, 'utf-8');
  }
  return {
    rootDir,
    storesDir,
    apisDir,
    tasksDir,
    file: (relativePath: string): string => path.join(rootDir, relativePath),
  };
}

/**
 * Replaces the SDK of the package with one as old as the published 0.10.0:
 * the built SDK without the readers of tools, skills and feeds, and with task
 * descriptors that carry no runtime.
 */
function installOlderSdk(cloud: ScaffoldedCloudPackage): void {
  const packageDir = cloud.file('node_modules/@walde.ai/sdk');
  fs.rmSync(packageDir);
  fs.mkdirSync(packageDir);
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: '@walde.ai/sdk', main: './index.js', exports: { '.': './index.js', './node': './index.js' } }), 'utf-8');
  fs.writeFileSync(path.join(packageDir, 'index.js'), [
    `const { readToolsModule, readSkillsModule, readFeedsModule, ...sdk } = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
    'module.exports = { ...sdk, readTaskDescriptor: (...args) => { const { runtime, ...task } = sdk.readTaskDescriptor(...args); return task; } };',
    '',
  ].join('\n'), 'utf-8');
}

/** A temporary root of its own for one runner: no other runner, in this worker or another, writes to it. */
function createTemporaryRoot(): string {
  const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-descriptor-spec-temp-'));
  TEMP_ROOTS.push(temporaryRoot);
  return temporaryRoot;
}

function runnerWithTimeout(timeoutMs: number): EsbuildCloudDescriptorRunner {
  return new EsbuildCloudDescriptorRunner({
    timeoutMs,
    nodeExecutablePath: process.execPath,
    temporaryRootDirectory: createTemporaryRoot(),
  });
}

/** What a task that declares no runtime runs in. */
const DEFAULT_RUNTIME = { kind: 'dedicated', memoryMb: 512, timeoutSeconds: 30 };

const DEFAULT_STORE = [
  "import { WaldeStore } from '@walde.ai/sdk';",
  '',
  'export class LeadsStore extends WaldeStore {',
  "  static readonly partitionKey = 'email';",
  '}',
  '',
].join('\n');

/** A store module that records, beside the package.json, the path of the bundle it runs from. */
const BUNDLE_PATH_RECORDING_STORE = [
  "import { writeFileSync } from 'fs';",
  DEFAULT_STORE,
  "writeFileSync('bundle-path.txt', process.argv[1]);",
  '',
].join('\n');

const DECLARING_API = [
  "import { WaldeApi } from '@walde.ai/sdk';",
  '',
  'export class ContactForm extends WaldeApi<unknown, unknown> {',
  '  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };',
  '  readonly permissions = [LeadsStore.grant().read().write()];',
  '',
  '  async handler(): Promise<unknown> {',
  '    return undefined;',
  '  }',
  '}',
  '',
].join('\n');

const STORE_IMPORT = "import { LeadsStore } from '../stores/leads';\n";

const DEFAULT_SILENT_API = [
  "import { WaldeApi } from '@walde.ai/sdk';",
  '',
  'export class StatusApi extends WaldeApi<unknown, unknown> {',
  '  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };',
  '',
  '  async handler(): Promise<unknown> {',
  '    return undefined;',
  '  }',
  '}',
  '',
].join('\n');

const PLAIN_TASK = [
  "import { WaldeInput, WaldeTask } from '@walde.ai/sdk';",
  '',
  'export class DailyDigest extends WaldeTask {',
  '  readonly inputSchema = WaldeInput.none();',
  '  readonly triggers = [];',
  '',
  '  async handler(): Promise<void> {}',
  '}',
  '',
].join('\n');

afterEach(() => {
  while (TEMP_ROOTS.length > 0) {
    const rootDir = TEMP_ROOTS.pop();
    if (rootDir) {
      fs.rmSync(rootDir, { recursive: true, force: true });
    }
  }
});

describe('EsbuildCloudDescriptorRunner', () => {
  it('is tested against a built SDK that exports the descriptor readers', () => {
    const built = fs.readFileSync(path.join(SDK_PACKAGE_ROOT, 'dist/sdk/index.js'), 'utf-8');
    expect(built, 'The SDK dist is stale: run `npm run build:sdk` before this suite').toContain('readStoreModule');
    expect(built).toContain('readTaskDescriptor');
    expect(built).toContain('readUserPoolModule');
    expect(built).toContain('readChartModule');
    expect(built).toContain('readLedgerModule');
    expect(built).toContain('readApiPermissions');
    expect(built).toContain('WaldeStore');
    expect(built).toContain('WaldeUserPool');
  });

  it('reads a store module and an API task module of src/tasks that grants it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': DEFAULT_STORE,
      'src/tasks/contact-form.ts': `${STORE_IMPORT}${DECLARING_API}`,
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/contact-form.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([]);
    expect(output.stores).toEqual([
      {
        name: 'leads',
        partitionKey: 'email',
        sortKey: '',
        indexes: [],
        terminationProtection: true,
        schema: { currentVersion: '', versionCount: 0, jsonSchema: {} },
        exportComplete: true,
      },
    ]);
    expect(output.tasks).toEqual([
      {
        name: 'contact-form',
        kind: 'api',
        triggers: [{ kind: 'http-api', routeName: 'contact-form' }],
        permissions: [{ kind: 'store', name: 'leads', capabilities: ['read', 'write'] }],
        auth: { mode: 'public', branches: [] },
        environment: [],
        runtime: DEFAULT_RUNTIME,
      },
    ]);
    expect(output.taskFiles).toEqual({ 'contact-form': cloud.file('src/tasks/contact-form.ts') });
  });

  it('reads a tool and a task whose classes share one name, each under its own', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': DEFAULT_STORE,
      'src/tools/contact-form.ts': [
        "import { WaldeTool } from '@walde.ai/sdk';",
        "import { z } from 'zod';",
        "import { LeadsStore } from '../stores/leads';",
        'export class ContactForm extends WaldeTool<{ email: string }, string> {',
        "  readonly description = 'Records a lead.';",
        '  readonly inputSchema = z.object({ email: z.string() });',
        '  readonly outputSchema = z.string();',
        '  readonly permissions = [LeadsStore.grant().write()];',
        "  async handler(): Promise<string> { return 'ok'; }",
        '}',
      ].join('\n'),
      'src/tasks/contact-form.ts': `${STORE_IMPORT}${DECLARING_API}`,
    });
    fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), cloud.file('node_modules/zod'), 'dir');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/contact-form.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      toolFilePaths: [cloud.file('src/tools/contact-form.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([]);
    expect(output.tasks.map((task) => task.name)).toEqual(['contact-form']);
    expect(output.tools).toEqual([{
      filePath: cloud.file('src/tools/contact-form.ts'),
      fileName: 'contact-form',
      toolName: 'contact_form',
      className: 'ContactForm',
      description: 'Records a lead.',
      inputJsonSchema: { type: 'object', properties: { email: { type: 'string' } }, required: ['email'] },
      outputJsonSchema: { type: 'string' },
      permissions: [{ kind: 'store', name: 'leads', capabilities: ['write'] }],
    }]);
  });

  it('reads a skill and a tool whose classes share one name, with the text of SKILL.md and the names of its tools', async () => {
    const tool = (className: string): string => [
      "import { WaldeTool } from '@walde.ai/sdk';",
      "import { z } from 'zod';",
      `export class ${className} extends WaldeTool<unknown, string> {`,
      "  readonly description = 'Records a refund.';",
      '  readonly inputSchema = z.object({});',
      '  readonly outputSchema = z.string();',
      "  async handler(): Promise<string> { return 'ok'; }",
      '}',
    ].join('\n');
    const cloud = scaffoldCloudPackage({
      'src/tools/refunds.ts': tool('Refunds'),
      'src/tools/record-refund-2.ts': tool('RecordRefund2'),
      'src/skills/refunds.ts': [
        "import { WaldeSkill } from '@walde.ai/sdk';",
        "import { Refunds as RefundsTool } from '../tools/refunds';",
        "import { RecordRefund2 } from '../tools/record-refund-2';",
        'export class Refunds extends WaldeSkill {',
        '  readonly tools = [RecordRefund2, RefundsTool];',
        "  readonly files = [{ name: 'policy', text: 'Within 30 days.' }];",
        '}',
      ].join('\n'),
      'src/skills/refunds/SKILL.md': '---\nname: refunds\ndescription: How to refund.\n---\n\n# Refunds\n',
    });
    fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), cloud.file('node_modules/zod'), 'dir');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      toolFilePaths: [cloud.file('src/tools/record-refund-2.ts'), cloud.file('src/tools/refunds.ts')],
      skillFilePaths: [cloud.file('src/skills/refunds.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([]);
    expect(output.skills).toEqual([{
      filePath: cloud.file('src/skills/refunds.ts'),
      className: 'Refunds',
      name: 'refunds',
      description: 'How to refund.',
      text: '# Refunds\n',
      files: [{ name: 'policy', text: 'Within 30 days.' }],
      toolNames: ['record_refund_2', 'refunds'],
    }]);
  });

  it('leaves out the tools, skills and feeds directories when the SDK of the project has no reader for them', async () => {
    // Neither helper compiles into the bundle: a top-level await is no CommonJS.
    const helper = 'await Promise.resolve();\nexport const helper = 1;\n';
    const cloud = scaffoldCloudPackage({
      'src/tasks/status-api.ts': DEFAULT_SILENT_API,
      'src/tools/import-prices.ts': helper,
      'src/skills/score.ts': helper,
      'src/feeds/rss.ts': helper,
    });
    installOlderSdk(cloud);
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/status-api.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      toolFilePaths: [cloud.file('src/tools/import-prices.ts')],
      skillFilePaths: [cloud.file('src/skills/score.ts')],
      feedFilePaths: [cloud.file('src/feeds/rss.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([]);
    expect(output.tasks.map((task) => [task.name, task.runtime])).toEqual([['status-api', undefined]]);
    expect(output.tools).toEqual([]);
    expect(output.skills).toEqual([]);
    expect(output.feeds).toEqual([]);
    expect(output.unreadDirectories).toEqual(['tools', 'skills', 'feeds']);
  });

  it('refuses a declared feed when the SDK of the project has no reader for it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/feeds/announcements.ts': "import { WaldeFeed } from '@walde.ai/sdk';\nexport class Announcements extends WaldeFeed {}\n",
    });
    installOlderSdk(cloud);
    await expect(runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      feedFilePaths: [cloud.file('src/feeds/announcements.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    })).rejects.toThrow(/declares a feed, and the @walde\.ai\/sdk installed in dev\/cloud does not support feeds/);
  });

  it('reads a chart module of src/charts and a task that grants it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/charts/italian-gaap.ts': [
        "import { WaldeChartOfAccounts } from '@walde.ai/sdk';",
        '',
        'export class ItalianGaap extends WaldeChartOfAccounts {}',
        '',
      ].join('\n'),
      'src/tasks/open-company.ts': [
        "import { WaldeApi } from '@walde.ai/sdk';",
        "import { ItalianGaap } from '../charts/italian-gaap';",
        '',
        'export class OpenCompany extends WaldeApi<unknown, unknown> {',
        '  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };',
        '  readonly permissions = [ItalianGaap.grant().manage().read()];',
        '  async handler(): Promise<unknown> {',
        '    return undefined;',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/open-company.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      chartFilePaths: [cloud.file('src/charts/italian-gaap.ts')],
      userPoolFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.failures).toEqual([]);
    expect(output.charts).toEqual([
      { name: 'italian-gaap', terminationProtection: true, properties: { version: '', jsonSchema: {}, complete: true } },
    ]);
    expect(output.tasks[0].permissions).toEqual([{ kind: 'chart', name: 'italian-gaap', capabilities: ['read', 'manage'] }]);
  });

  it('reads a ledger module of src/ledgers whose chart is a chart of the project, and a task that grants it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/charts/italian-gaap.ts': [
        "import { WaldeChartOfAccounts } from '@walde.ai/sdk';",
        '',
        'export class ItalianGaap extends WaldeChartOfAccounts {}',
        '',
      ].join('\n'),
      'src/ledgers/books.ts': [
        "import { WaldeLedger } from '@walde.ai/sdk';",
        "import { ItalianGaap } from '../charts/italian-gaap';",
        '',
        'export class Books extends WaldeLedger {',
        '  static readonly chart = ItalianGaap;',
        '}',
        '',
      ].join('\n'),
      'src/tasks/post-invoice.ts': [
        "import { WaldeApi } from '@walde.ai/sdk';",
        "import { Books } from '../ledgers/books';",
        '',
        'export class PostInvoice extends WaldeApi<unknown, unknown> {',
        '  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };',
        '  readonly permissions = [Books.grant().post().read()];',
        '  async handler(): Promise<unknown> {',
        '    return undefined;',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/post-invoice.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      chartFilePaths: [cloud.file('src/charts/italian-gaap.ts')],
      ledgerFilePaths: [cloud.file('src/ledgers/books.ts')],
      userPoolFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.failures).toEqual([]);
    expect(output.ledgers).toEqual([{ name: 'books', chart: 'italian-gaap', terminationProtection: true }]);
    expect(output.tasks[0].permissions).toEqual([{ kind: 'ledger', name: 'books', capabilities: ['read', 'post'] }]);
  });

  it('reads a file store module of src/files and a task that grants it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/files/contract-scans.ts': [
        "import { WaldeFiles } from '@walde.ai/sdk';",
        '',
        'export class ContractScans extends WaldeFiles {',
        "  static readonly accept = ['application/pdf', 'image/*'];",
        '  static readonly maxSizeBytes = 26214400;',
        '}',
        '',
      ].join('\n'),
      'src/files/broken.ts': [
        "import { WaldeFiles } from '@walde.ai/sdk';",
        '',
        'export class Broken extends WaldeFiles {',
        "  static readonly accept = ['PDF'];",
        '}',
        '',
      ].join('\n'),
      'src/tasks/scan-desk.ts': [
        "import { WaldeApi } from '@walde.ai/sdk';",
        "import { ContractScans } from '../files/contract-scans';",
        '',
        'export class ScanDesk extends WaldeApi<unknown, unknown> {',
        '  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };',
        '  readonly permissions = [ContractScans.grant().write().read()];',
        '  async handler(): Promise<unknown> {',
        '    return undefined;',
        '  }',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/scan-desk.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      fileFilePaths: [cloud.file('src/files/contract-scans.ts'), cloud.file('src/files/broken.ts')],
      userPoolFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.files).toEqual([{ name: 'contract-scans', access: 'private', accept: ['application/pdf', 'image/*'], maxSizeBytes: 26214400, terminationProtection: true }]);
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].message).toContain('breaks rule 4');
    expect(output.tasks[0].permissions).toEqual([{ kind: 'files', name: 'contract-scans', capabilities: ['read', 'write'] }]);
  }, 30_000);

  it('reports a ledger whose chart class is not exported by a file of src/charts', async () => {
    const cloud = scaffoldCloudPackage({
      'src/charts/italian-gaap.ts': [
        "import { WaldeChartOfAccounts } from '@walde.ai/sdk';",
        '',
        'export class ItalianGaap extends WaldeChartOfAccounts {}',
        '',
      ].join('\n'),
      'src/elsewhere/us-gaap.ts': [
        "import { WaldeChartOfAccounts } from '@walde.ai/sdk';",
        '',
        'export class UsGaap extends WaldeChartOfAccounts {}',
        '',
      ].join('\n'),
      'src/ledgers/us-books.ts': [
        "import { WaldeLedger } from '@walde.ai/sdk';",
        "import { UsGaap } from '../elsewhere/us-gaap';",
        '',
        'export class UsBooks extends WaldeLedger {',
        '  static readonly chart = UsGaap;',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      chartFilePaths: [cloud.file('src/charts/italian-gaap.ts')],
      ledgerFilePaths: [cloud.file('src/ledgers/us-books.ts')],
      userPoolFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.ledgers).toEqual([]);
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].file).toBe(cloud.file('src/ledgers/us-books.ts'));
    expect(output.failures[0].message).toMatch(/names the chart class "UsGaap", which is not a chart of the project/);
  });

  it('reads a plain WaldeTask of src/tasks as kind task with its triggers, for ReadCloudDescriptor to judge', async () => {
    const cloud = scaffoldCloudPackage({
      'src/tasks/daily-digest.ts': PLAIN_TASK,
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/daily-digest.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      userPoolFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.failures).toEqual([]);
    expect(output.tasks).toEqual([
      { name: 'daily-digest', kind: 'task', triggers: [], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME },
    ]);
  });

  it('shares one SDK module with the store files, so the reader recognizes their classes', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': DEFAULT_STORE,
      'src/apis/contact-form.ts': `${STORE_IMPORT}${DECLARING_API}`,
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.failures).toEqual([]);
    expect(output.stores.map((store) => store.name)).toEqual(['leads']);
  });

  it('reads an empty project: no stores means no stores, and no task files means no tasks', async () => {
    const cloud = scaffoldCloudPackage({});
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      storesDirectoryPath: path.join(cloud.rootDir, 'src/stores'),
      userPoolFilePaths: [],
    });
    expect(output).toEqual({
      stores: [],
      charts: [],
      tools: [],
      skills: [],
      ledgers: [],
      files: [],
      unreadDirectories: [],
      feeds: [],
      userPools: [],
      tasks: [],
      taskFiles: {},
      userPoolFiles: {},
      storeFiles: {},
      presetApis: [],
      presetUserPools: [],
      failures: [],
    });
  });

  it('works when the stores directory does not exist at all', async () => {
    const cloud = scaffoldCloudPackage({ 'src/apis/status-api.ts': DEFAULT_SILENT_API });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/apis/status-api.ts'), sourceKind: 'apis' }],
      storeFilePaths: [],
      storesDirectoryPath: path.join(cloud.rootDir, 'src/stores-absent'),
      userPoolFilePaths: [],
    });
    expect(output.tasks).toEqual([
      { name: 'status-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'status-api' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME },
    ]);
    expect(output.stores).toEqual([]);
  });

  it('fails the module, naming the file, when the store class is the default export', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': DEFAULT_STORE.replace('export class LeadsStore', 'export default class LeadsStore'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.stores).toEqual([]);
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].file).toBe(cloud.file('src/stores/leads.ts'));
    expect(output.failures[0].message).toContain('leads.ts');
    expect(output.failures[0].message).toContain('rule 1');
    expect(output.failures[0].message).toContain('default export');
  });

  it('fails the module, naming the file, when a store module throws while loading', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': "throw new Error('leads cannot load');\n",
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.failures.map((failure) => failure.file)).toEqual([cloud.file('src/stores/leads.ts')]);
    expect(output.failures[0].message).toContain('leads cannot load');
  });

  it('fails the module, naming the file, when the task class is missing or misnamed', async () => {
    const cloud = scaffoldCloudPackage({ 'src/apis/contact-form.ts': DECLARING_API.replace('ContactForm', 'Contact') });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/apis/contact-form.ts'), sourceKind: 'apis' }],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.tasks).toEqual([]);
    expect(output.failures[0].file).toBe(cloud.file('src/apis/contact-form.ts'));
    expect(output.failures[0].message).toContain('ContactForm');
  });

  it('reads a handler that declares nothing as declaring no store', async () => {
    const cloud = scaffoldCloudPackage({
      'src/apis/status-api.ts': DEFAULT_SILENT_API,
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/apis/status-api.ts'), sourceKind: 'apis' }],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.failures).toEqual([]);
    expect(output.tasks).toEqual([
      { name: 'status-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'status-api' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME },
    ]);
    expect(output.taskFiles).toEqual({ 'status-api': cloud.file('src/apis/status-api.ts') });
  });

  it('reads a duck-typed handler of src/apis that never extended WaldeApi, backfilling kind api and the HTTP trigger', async () => {
    const cloud = scaffoldCloudPackage({
      'src/apis/status-api.ts': DEFAULT_SILENT_API.replace('extends WaldeApi<unknown, unknown> ', ''),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/apis/status-api.ts'), sourceKind: 'apis' }],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.failures).toEqual([]);
    expect(output.tasks).toEqual([
      { name: 'status-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'status-api' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME },
    ]);
  });

  it('reads the runtime each task declares, one value shared by two tasks included, and the defaults for a legacy class that extends nothing', async () => {
    const task = (className: string): string => [
      "import { WaldeInput, WaldeSchedule, WaldeTask, WaldeTrigger } from '@walde.ai/sdk';",
      "import { LONG_RUN } from '../runtimes';",
      '',
      `export class ${className} extends WaldeTask {`,
      '  readonly inputSchema = WaldeInput.none();',
      '  readonly runtime = LONG_RUN;',
      "  readonly triggers = [WaldeTrigger.schedule('nightly', WaldeSchedule.daily().at('02:00').inTimeZone('UTC'))];",
      '  async handler(): Promise<void> {}',
      '}',
      '',
    ].join('\n');
    const cloud = scaffoldCloudPackage({
      'src/runtimes.ts': "import { WaldeRuntime } from '@walde.ai/sdk';\nexport const LONG_RUN = WaldeRuntime.dedicated({ memory: 2048, timeout: '10m' });\n",
      'src/tasks/import-prices.ts': task('ImportPrices'),
      'src/tasks/sync-stock.ts': task('SyncStock'),
      'src/apis/legacy-ping.ts': 'export class LegacyPing {\n  readonly inputSchema = { safeParse: (input: unknown) => ({ success: true, data: input }) };\n  async handler(): Promise<unknown> { return {}; }\n}\n',
    });

    const output = await runnerWithTimeout(30_000).run({
      taskFilePaths: [
        { filePath: cloud.file('src/tasks/import-prices.ts'), sourceKind: 'tasks' },
        { filePath: cloud.file('src/tasks/sync-stock.ts'), sourceKind: 'tasks' },
        { filePath: cloud.file('src/apis/legacy-ping.ts'), sourceKind: 'apis' },
      ],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([]);
    const runtimes = Object.fromEntries(output.tasks.map((read) => [read.name, read.runtime]));
    expect(runtimes).toEqual({
      'import-prices': { kind: 'dedicated', memoryMb: 2048, timeoutSeconds: 600 },
      'sync-stock': { kind: 'dedicated', memoryMb: 2048, timeoutSeconds: 600 },
      'legacy-ping': DEFAULT_RUNTIME,
    });
  });

  it('refuses a runtime that does not fit its task, naming the file', async () => {
    const cloud = scaffoldCloudPackage({
      'src/tasks/status-api.ts': DEFAULT_SILENT_API
        .replace('{ WaldeApi }', '{ WaldeApi, WaldeRuntime }')
        .replace("  async handler", "  readonly runtime = WaldeRuntime.dedicated({ timeout: '45s' });\n\n  async handler"),
    });

    const output = await runnerWithTimeout(30_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/status-api.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });

    expect(output.tasks).toEqual([]);
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].file).toBe(cloud.file('src/tasks/status-api.ts'));
    expect(output.failures[0].message).toContain('declares a runtime with timeout "45s", but a task reached over HTTP answers within 30 seconds; shorten the timeout, or move the long work to a task started by an event.');
  });

  it('fails the push when a module hangs: the child is killed after the timeout', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': "import { WaldeStore } from '@walde.ai/sdk';\nwhile (true) { /* hang */ }\nexport class LeadsStore extends WaldeStore {}\n",
    });
    const startedAt = Date.now();
    const attempt = runnerWithTimeout(1_500).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt).rejects.toThrow(/did not finish within 1\.5 seconds/);
    expect(Date.now() - startedAt).toBeLessThan(15_000);
  });

  it('fails the push with the last twenty lines of the child standard error when a module exits', async () => {
    const lines = Array.from({ length: 40 }, (_: unknown, index: number): string => `noise line ${index + 1}`);
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': [
        "import { WaldeStore } from '@walde.ai/sdk';",
        ...lines.map((line): string => `console.error('${line}');`),
        'console.error("the last line before exiting");',
        'process.exit(7);',
        'export class LeadsStore extends WaldeStore {}',
        '',
      ].join('\n'),
    });
    const attempt = runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt).rejects.toThrow(/exited with status 7/);
    const message = await (attempt.catch((error: unknown) => (error as Error).message) as Promise<string>);
    expect(message).toContain('the last line before exiting');
    expect(message).toContain('noise line 22');
    expect(message).toContain('noise line 40');
    expect(message).not.toContain('noise line 21');
    expect(message).not.toContain('noise line 20');
    expect(message.match(/noise line \d+/g)).toHaveLength(19);
  });

  it('ignores what the child prints to standard output', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': `console.log('chatty stdout');\n${DEFAULT_STORE}`,
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.stores.map((store) => store.name)).toEqual(['leads']);
  });

  it('fails with a system error when the child exits cleanly without writing the descriptor', async () => {
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': "import { WaldeStore } from '@walde.ai/sdk';\nprocess.exit(0);\nexport class LeadsStore extends WaldeStore {}\n",
    });
    const attempt = runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeSystemError);
    await expect(attempt).rejects.toThrow(/without writing the descriptor/);
  });

  it('fails with a configuration error when a module does not compile', async () => {
    const cloud = scaffoldCloudPackage({ 'src/stores/leads.ts': 'export class {{{\n' });
    const attempt = runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt).rejects.toThrow(/leads\.ts/);
  });

  it('refuses a stores directory with no package.json in any ancestor', async () => {
    const rootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-descriptor-orphan-'));
    TEMP_ROOTS.push(rootDir);
    const storesDir = path.join(rootDir, 'src/stores');
    fs.mkdirSync(storesDir, { recursive: true });
    fs.writeFileSync(path.join(storesDir, 'leads.ts'), DEFAULT_STORE, 'utf-8');
    const attempt = runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [path.join(storesDir, 'leads.ts')],
      storesDirectoryPath: storesDir,
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toBeInstanceOf(WaldeConfigurationError);
    await expect(attempt).rejects.toThrow(/package\.json/);
  });

  it('builds with the cloud package as the working directory, so a module resolves its own dependencies', async () => {
    const cloud = scaffoldCloudPackage({
      'src/lib/key.ts': "export const KEY = 'customer_id';\n",
      'src/stores/leads.ts': [
        "import { WaldeStore } from '@walde.ai/sdk';",
        "import { KEY } from '../lib/key';",
        '',
        'export class LeadsStore extends WaldeStore {',
        '  static readonly partitionKey = KEY;',
        '}',
        '',
      ].join('\n'),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    expect(output.stores).toEqual([
      {
        name: 'leads',
        partitionKey: 'customer_id',
        sortKey: '',
        indexes: [],
        terminationProtection: true,
        schema: { currentVersion: '', versionCount: 0, jsonSchema: {} },
        exportComplete: true,
      },
    ]);
  });

  it('leaves no temporary directory behind in its temporary root when the run succeeds', async () => {
    const temporaryRootDirectory = createTemporaryRoot();
    const runner = new EsbuildCloudDescriptorRunner({
      timeoutMs: 20_000,
      nodeExecutablePath: process.execPath,
      temporaryRootDirectory,
    });
    const cloud = scaffoldCloudPackage({ 'src/stores/leads.ts': BUNDLE_PATH_RECORDING_STORE });
    await runner.run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    const bundlePath = fs.readFileSync(cloud.file('bundle-path.txt'), 'utf-8');
    expect(path.dirname(path.dirname(bundlePath))).toBe(temporaryRootDirectory);
    expect(fs.readdirSync(temporaryRootDirectory)).toEqual([]);
  });

  it('leaves no temporary directory behind in its temporary root when the run fails', async () => {
    const temporaryRootDirectory = createTemporaryRoot();
    const runner = new EsbuildCloudDescriptorRunner({
      timeoutMs: 20_000,
      nodeExecutablePath: process.execPath,
      temporaryRootDirectory,
    });
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': `${BUNDLE_PATH_RECORDING_STORE}process.exit(7);\n`,
    });
    const attempt = runner.run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      storesDirectoryPath: cloud.storesDir,
      userPoolFilePaths: [],
    });
    await expect(attempt).rejects.toThrow(/exited with status 7/);
    const bundlePath = fs.readFileSync(cloud.file('bundle-path.txt'), 'utf-8');
    expect(path.dirname(path.dirname(bundlePath))).toBe(temporaryRootDirectory);
    expect(fs.readdirSync(temporaryRootDirectory)).toEqual([]);
  });

  it('reads user pool modules and reports rule violations per pool file', async () => {
    const cloud = scaffoldCloudPackage({
      'src/user-pools/users.ts': [
        "import { WaldeUserPool, WaldeUserGroup, WaldeUserAttribute } from '@walde.ai/sdk';",
        '',
        'export class UsersUserPool extends WaldeUserPool {',
        '  static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;',
        '  static readonly groups = {',
        '    admin: WaldeUserGroup.group(),',
        '    legacy: WaldeUserGroup.group().unprotected(),',
        '  };',
        '  static readonly attributes = {',
        '    companyName: WaldeUserAttribute.string().optional(),',
        '  };',
        '}',
        '',
      ].join('\n'),
      'src/user-pools/broken.ts': [
        "import { WaldeUserPool, WaldeUserAttribute } from '@walde.ai/sdk';",
        '',
        'export class BrokenUserPool extends WaldeUserPool {',
        '  static readonly selfSignUp = WaldeUserPool.SELF_SIGN_UP_ENABLED;',
        '  static readonly attributes = {',
        '    org: WaldeUserAttribute.string(),',
        '  };',
        '}',
        '',
      ].join('\n'),
    });

    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts'), cloud.file('src/user-pools/broken.ts')],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.userPools).toEqual([
      {
        name: 'users',
        declaredDefault: false,
        selfSignUp: true,
        groups: [
          { name: 'admin', terminationProtection: true },
          { name: 'legacy', terminationProtection: false },
        ],
        attributes: [{ name: 'companyName', type: 'string', required: false }],
        passwordPolicy: {
          minimumLength: 8,
          requireUppercase: true,
          requireLowercase: true,
          requireNumbers: true,
          requireSymbols: false,
        },
        mfa: 'off',
        terminationProtection: true,
        identityProviders: [],
        oauthCallbackPath: '/auth/callback',
      },
    ]);
    expect(output.userPoolFiles).toEqual({ users: cloud.file('src/user-pools/users.ts') });
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].file).toBe(cloud.file('src/user-pools/broken.ts'));
    expect(output.failures[0].message).toContain("required attribute 'org'");
  });

  it('normalizes each API auth rule against the loaded user pools and refuses invalid auth rules naming the file', async () => {
    const cloud = scaffoldCloudPackage({
      'src/user-pools/users.ts': [
        "import { WaldeUserPool, WaldeUserGroup } from '@walde.ai/sdk';",
        'export class UsersUserPool extends WaldeUserPool {',
        '  static readonly groups = { admin: WaldeUserGroup.group() };',
        '}',
      ].join('\n'),
      'src/apis/default-protected.ts': [
        "import { WaldeApi } from '@walde.ai/sdk';",
        'export class DefaultProtected extends WaldeApi<undefined, void> {',
        '  readonly inputSchema = { safeParse: (x: unknown) => ({ success: true, data: x as undefined }) };',
        '  async handler() {}',
        '}',
      ].join('\n'),
      'src/apis/open-endpoint.ts': [
        "import { WaldeApi, WaldeAuth } from '@walde.ai/sdk';",
        'export class OpenEndpoint extends WaldeApi<undefined, void> {',
        '  readonly inputSchema = { safeParse: (x: unknown) => ({ success: true, data: x as undefined }) };',
        '  readonly auth = WaldeAuth.public();',
        '  async handler() {}',
        '}',
      ].join('\n'),
      'src/apis/bad-group.ts': [
        "import { WaldeApi, WaldeAuth } from '@walde.ai/sdk';",
        "import { UsersUserPool } from '../user-pools/users';",
        'export class BadGroup extends WaldeApi<undefined, void> {',
        '  readonly inputSchema = { safeParse: (x: unknown) => ({ success: true, data: x as undefined }) };',
        "  readonly auth = (WaldeAuth.pool(UsersUserPool).groups as (...g: string[]) => any)('nonexistent');",
        '  async handler() {}',
        '}',
      ].join('\n'),
    });

    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [
        { filePath: cloud.file('src/apis/default-protected.ts'), sourceKind: 'apis' },
        { filePath: cloud.file('src/apis/open-endpoint.ts'), sourceKind: 'apis' },
        { filePath: cloud.file('src/apis/bad-group.ts'), sourceKind: 'apis' },
      ],
      storeFilePaths: [],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
      storesDirectoryPath: cloud.storesDir,
    });

    expect(output.tasks).toEqual([
      {
        name: 'default-protected',
        kind: 'api',
        triggers: [{ kind: 'http-api', routeName: 'default-protected' }],
        permissions: [],
        auth: { mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] },
        environment: [],
        runtime: DEFAULT_RUNTIME,
      },
      {
        name: 'open-endpoint',
        kind: 'api',
        triggers: [{ kind: 'http-api', routeName: 'open-endpoint' }],
        permissions: [],
        auth: { mode: 'public', branches: [] },
        environment: [],
        runtime: DEFAULT_RUNTIME,
      },
    ]);
    expect(output.failures).toHaveLength(1);
    expect(output.failures[0].file).toBe(cloud.file('src/apis/bad-group.ts'));
    expect(output.failures[0].message).toContain('nonexistent');
  });

  it('reads feeds after the pools, with the rule resolved and the grants of authorize, and reports a feed that breaks a rule', async () => {
    const feed = (name: string, members: string[]): string => [
      "import { WaldeAuth, WaldeFeed, WaldeInput } from '@walde.ai/sdk';",
      "import { LeadsStore } from '../stores/leads';",
      "import { UsersUserPool } from '../user-pools/users';",
      'const any = { safeParse: (value: any) => ({ success: true as const, data: value }) };',
      "const order = { safeParse: (value: any) => typeof value?.orderId === 'string' ? { success: true as const, data: value } : { success: false as const, error: new Error('orderId') } };",
      `export class ${name} extends WaldeFeed {`,
      ...members,
      '}',
    ].join('\n');
    const cloud = scaffoldCloudPackage({
      'src/stores/leads.ts': DEFAULT_STORE,
      'src/user-pools/users.ts': "import { WaldeUserPool } from '@walde.ai/sdk';\nexport class UsersUserPool extends WaldeUserPool {}\n",
      'src/feeds/announcements.ts': feed('Announcements', ['readonly params = WaldeInput.none();', 'readonly message = any;', 'readonly auth = WaldeAuth.public();']),
      'src/feeds/order-status.ts': feed('OrderStatus', [
        'readonly params = order;', 'readonly message = any;', 'readonly auth = WaldeAuth.pool(UsersUserPool);',
        'readonly permissions = [LeadsStore.grant().read()];', 'async authorize() { return true; }',
      ]),
      'src/feeds/unchecked.ts': feed('Unchecked', ['readonly params = order;', 'readonly message = any;', 'readonly auth = WaldeAuth.pool(UsersUserPool);']),
    });
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [],
      storeFilePaths: [cloud.file('src/stores/leads.ts')],
      userPoolFilePaths: [cloud.file('src/user-pools/users.ts')],
      feedFilePaths: ['announcements', 'order-status', 'unchecked'].map((name) => cloud.file(`src/feeds/${name}.ts`)),
      storesDirectoryPath: cloud.storesDir,
    });
    expect(output.feeds).toEqual([
      { name: 'announcements', auth: { mode: 'public', branches: [] }, parameters: false, check: 'none', permissions: [] },
      {
        name: 'order-status',
        auth: { mode: 'required', branches: [{ pool: 'users', rule: 'signed-in', values: [] }] },
        parameters: true,
        check: 'method',
        permissions: [{ kind: 'store', name: 'leads', capabilities: ['read'] }],
      },
    ]);
    expect(output.failures).toEqual([{
      file: cloud.file('src/feeds/unchecked.ts'),
      message: expect.stringContaining('dev/cloud/src/feeds/unchecked.ts: feed "unchecked" is private and has parameters, so it must say who may use which.'),
    }]);
  });
});
