import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { STEP_CONTRACT_VERSION } from '@/sdk/contracts/workflow-step/v1/step-contract-version';
import { WaldeConfigurationError, WaldeSystemError } from '@/sdk/domain/errors';
import type { CloudDescriptorRunInput, CloudDescriptorRunOutput } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { EsbuildCloudDescriptorRunner } from '@/sdk/infra/adapters/esbuild-cloud-descriptor-runner';

// Every run bundles a project and starts a process, which takes several seconds on a busy machine.
vi.setConfig({ testTimeout: 60_000 });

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
 * the built SDK without the readers of the directories that came later, and
 * with task descriptors that carry no runtime.
 */
function installOlderSdk(cloud: ScaffoldedCloudPackage): void {
  const packageDir = cloud.file('node_modules/@walde.ai/sdk');
  fs.rmSync(packageDir);
  fs.mkdirSync(packageDir);
  fs.writeFileSync(path.join(packageDir, 'package.json'), JSON.stringify({ name: '@walde.ai/sdk', main: './index.js', exports: { '.': './index.js', './node': './index.js' } }), 'utf-8');
  fs.writeFileSync(path.join(packageDir, 'index.js'), [
    `const { readToolsModule, readSkillsModule, readFeedsModule, readAgentsModule, readStepsModule, readConnectorModule, readWorkflowModule, readCaseCategoriesModule, readWhatsAppTemplateModule, ...sdk } = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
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

/** A project depends on zod itself; the scaffold borrows the SDK's copy. */
function linkZod(rootDir: string): void {
  fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), path.join(rootDir, 'node_modules/zod'), 'dir');
}

const CONNECTOR = [
  "import { WaldeConnector, WaldeEnv } from '@walde.ai/sdk';",
  "import { z } from 'zod';",
  'export class Stripe extends WaldeConnector {',
  '  readonly environment = { STRIPE_SECRET_KEY: WaldeEnv.secret() };',
  '  readonly tools = {',
  "    refundPayment: this.tool({ description: 'Refunds one.', inputSchema: z.object({ id: z.string() }), outputSchema: z.object({ refundId: z.string() }),",
  '      handler: async (input: { id: string }) => ({ refundId: `${this.env().STRIPE_SECRET_KEY.length}-${input.id}` }) }),',
  "    listPrices: this.tool({ description: 'Lists prices.', inputSchema: z.object({}), outputSchema: z.object({}), handler: async () => ({}) }),",
  '  };',
  '}',
].join('\n');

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
    expect(built).toContain('readWorkflowModule');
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
        stepContract: null,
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
      needs: [],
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

  it('reads a connector with its SKILL.md, and each of its tools as a task', async () => {
    const cloud = scaffoldCloudPackage({
      'src/connectors/stripe.ts': CONNECTOR,
      'src/connectors/stripe/SKILL.md': '---\nname: stripe\ndescription: Refunds payments.\n---\nLook it up.\n',
    });
    linkZod(cloud.rootDir);
    const filePath = cloud.file('src/connectors/stripe.ts');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: cloud.storesDir, connectorFilePaths: [filePath],
    });

    expect(output.failures).toEqual([]);
    expect(output.connectors).toEqual([expect.objectContaining({
      name: 'stripe', className: 'Stripe', filePath, description: 'Refunds payments.', instructions: 'Look it up.\n',
      tools: [
        expect.objectContaining({ key: 'listPrices', taskName: 'stripe-list-prices', runtime: DEFAULT_RUNTIME }),
        expect.objectContaining({ key: 'refundPayment', taskName: 'stripe-refund-payment', definitionHash: expect.stringMatching(/^[0-9a-f]{64}$/) }),
      ],
    })]);
    expect(output.tasks).toEqual(['stripe-list-prices', 'stripe-refund-payment'].map((name) => expect.objectContaining({
      name, kind: 'connector-tool', triggers: [], permissions: [], environment: [{ name: 'STRIPE_SECRET_KEY', kind: 'secret', required: true }],
    })));
    expect(output.taskFiles).toEqual({ 'stripe-list-prices': filePath, 'stripe-refund-payment': filePath });
  });

  it('names the connectors that an agent uses, and refuses a class whose file is not one of them', async () => {
    const agent = [
      "import { WaldeAgent } from '@walde.ai/sdk';",
      "import { Stripe } from '../connectors/stripe';",
      "export class Support extends WaldeAgent { readonly instructions = 'You help.'; readonly connectors = [Stripe.use().allow('listPrices')]; }",
    ].join('\n');
    const cloud = scaffoldCloudPackage({
      'src/connectors/stripe.ts': CONNECTOR,
      'src/connectors/stripe/SKILL.md': '---\nname: stripe\ndescription: Refunds payments.\n---\nLook it up.\n',
      'src/agents/support.ts': agent,
    });
    linkZod(cloud.rootDir);
    const input = { taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: cloud.storesDir, agentFilePaths: [cloud.file('src/agents/support.ts')] };

    const output = await runnerWithTimeout(20_000).run({ ...input, connectorFilePaths: [cloud.file('src/connectors/stripe.ts')] });
    expect(output.failures).toEqual([]);
    expect(output.agents).toMatchObject([{ name: 'support', connectors: [{ connector: 'stripe', tool: 'listPrices', limits: [] }] }]);

    const without = await runnerWithTimeout(20_000).run(input);
    expect(without.failures.map(({ message }) => message)).toEqual(['The agent "support" uses the class Stripe, which no file of connectors/ exports.']);
  });

  it('reads the limits of an agent, and refuses one on a value that the schema of the tool changes', async () => {
    const agentWith = (limits: string): string => [
      "import { WaldeAgent, WaldeParam } from '@walde.ai/sdk';",
      "import { Words } from '../connectors/words';",
      `export class Support extends WaldeAgent { readonly instructions = 'You help.'; readonly connectors = [Words.use().allow('define', ${limits})]; }`,
    ].join('\n');
    const outputWith = async (limits: string): Promise<CloudDescriptorRunOutput> => {
      const cloud = scaffoldCloudPackage({
        'src/connectors/words.ts': [
          "import { WaldeConnector } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          'export class Words extends WaldeConnector {',
          "  readonly tools = { define: this.tool({ description: 'Defines a word.', outputSchema: z.object({}), handler: async () => ({}),",
          '    inputSchema: z.object({ word: z.string().toLowerCase(), language: z.string(), count: z.number() }) }) };',
          '}',
        ].join('\n'),
        'src/connectors/words/SKILL.md': '---\nname: words\ndescription: Defines words.\n---\nLook it up.\n',
        'src/agents/support.ts': agentWith(limits),
      });
      linkZod(cloud.rootDir);
      return await runnerWithTimeout(20_000).run({
        taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: cloud.storesDir,
        connectorFilePaths: [cloud.file('src/connectors/words.ts')], agentFilePaths: [cloud.file('src/agents/support.ts')],
      });
    };

    const output = await outputWith("{ language: WaldeParam.fixed('en'), count: WaldeParam.range({ min: 1, max: 3 }) }");
    expect(output.failures).toEqual([]);
    expect(output.agents).toMatchObject([{
      connectors: [{
        connector: 'words',
        tool: 'define',
        limits: [
          { parameter: 'count', form: 'range', operands: { min: { kind: 'literal', value: 1 }, max: { kind: 'literal', value: 3 } } },
          { parameter: 'language', form: 'fixed', operands: { value: { kind: 'literal', value: 'en' } } },
        ],
      }],
    }]);

    const refused = await outputWith("{ word: WaldeParam.fixed('a') }");
    expect(refused.failures.map(({ message }) => message)).toEqual([
      'The parameter "word" of words.define cannot be limited, because its schema changes the value (overwrite). Remove the change from the schema and do it in the handler.',
    ]);
  });

  it('reports a connector without instructions, and two connectors whose tools give one task name', async () => {
    const skill = (name: string): string => `---\nname: ${name}\ndescription: d\n---\nText.\n`;
    const cloud = scaffoldCloudPackage({
      'src/connectors/github.ts': CONNECTOR.replace('class Stripe', 'class Github'),
      'src/connectors/stripe.ts': CONNECTOR,
      'src/connectors/stripe/SKILL.md': skill('stripe'),
      'src/connectors/stripe-list.ts': CONNECTOR.replace('class Stripe', 'class StripeList').replace('listPrices', 'prices'),
      'src/connectors/stripe-list/SKILL.md': skill('stripe-list'),
    });
    linkZod(cloud.rootDir);
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: cloud.storesDir,
      connectorFilePaths: ['github', 'stripe', 'stripe-list'].map((name) => cloud.file(`src/connectors/${name}.ts`)),
    });
    expect(output.failures.map((failure) => failure.message)).toEqual([
      'The connector "github" has no instructions. Write them in connectors/github/SKILL.md.',
      expect.stringContaining('both declare the task "stripe-list-prices"'),
    ]);
  });

  describe('workflows', () => {
    const stepTask = (className: string, output: string): string => [
      "import { WaldeTask } from '@walde.ai/sdk';",
      "import { z } from 'zod';",
      `export class ${className} extends WaldeTask<{ message: string }, unknown> {`,
      '  readonly inputSchema = z.object({ message: z.string() });',
      `  readonly outputSchema = z.object(${output});`,
      '  async handler(): Promise<unknown> { return {}; }',
      '}',
    ].join('\n');

    const workflow = (body: readonly string[]): string => [
      "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
      "import { z } from 'zod';",
      "import { Classify as ReadRequest, NotifyOwner } from '../steps';",
      "import { Helper } from '../domain/helper';",
      'const StateSchema = z.object({ message: z.string(), category: z.string().optional() });',
      'type State = z.infer<typeof StateSchema>;',
      'export class HandleRequestWorkflow extends WaldeWorkflow<State> {',
      '  static readonly stateSchema = StateSchema;',
      ...body,
      '}',
    ].join('\n');

    /** With `versions`, the workflow has a versions file and imports the two classes from the module `imported`. */
    const scaffoldWorkflow = (body: readonly string[], versioned?: { readonly versions: string; readonly imported: string }): ScaffoldedCloudPackage => {
      const cloud = scaffoldCloudPackage({
        'src/tasks/classify.ts': stepTask('Classify', '{ category: z.string() }'),
        'src/apis/notify-owner.ts': stepTask('NotifyOwner', '{}').replace(/WaldeTask/g, 'WaldeApi'),
        'src/domain/helper.ts': stepTask('Helper', '{}'),
        'src/steps.ts': "export { Classify } from './tasks/classify';\nexport { NotifyOwner } from './apis/notify-owner';\n",
        'src/workflows/handle-request.ts': versioned === undefined
          ? workflow(body)
          : `import { FlowV1, FlowV2 } from '${versioned.imported}';\n${workflow(body).replace('  static readonly stateSchema = StateSchema;\n', '')}`,
        ...(versioned === undefined ? {} : { 'src/workflows/handle-request.versions.ts': versioned.versions }),
      });
      fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), cloud.file('node_modules/zod'), 'dir');
      return cloud;
    };

    const run = async (cloud: ScaffoldedCloudPackage, files: Pick<CloudDescriptorRunInput, 'workflowVersionsFilePaths'> = {}) => await runnerWithTimeout(20_000).run({
      ...files,
      taskFilePaths: [
        { filePath: cloud.file('src/tasks/classify.ts'), sourceKind: 'tasks' },
        { filePath: cloud.file('src/apis/notify-owner.ts'), sourceKind: 'apis' },
      ],
      storeFilePaths: [],
      userPoolFilePaths: [],
      workflowFilePaths: [cloud.file('src/workflows/handle-request.ts')],
      storesDirectoryPath: cloud.storesDir,
    });

    it('reads a workflow after the tasks, and names the task of each step by the identity of its class', async () => {
      const cloud = scaffoldWorkflow([
        '  readonly steps = { classify: WaldeStep.of(ReadRequest), first: WaldeStep.of(NotifyOwner), second: WaldeStep.of(NotifyOwner), helper: WaldeStep.of(Helper) };',
        '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
        '    return [',
        '      WaldeTransition.start(steps.classify),',
        "      WaldeTransition.from(steps.classify).to(steps.first).when((s) => s.category.equals('order')),",
        '      WaldeTransition.from(steps.classify).to(steps.second),',
        '      WaldeTransition.from(steps.first, steps.second, steps.helper).toEnd(),',
        '    ];',
        '  }',
      ]);
      const output = await run(cloud);

      const message = { type: 'object', properties: { message: { type: 'string' } }, required: ['message'] };
      const notify = {
        kind: 'task',
        task: 'notify-owner',
        input: { kind: 'object', schema: message, isComplete: true },
        output: { kind: 'object', schema: { type: 'object', properties: {}, additionalProperties: false }, isComplete: true },
      };
      const onSuccess = { on: 'success', isForAny: false };
      expect(output.failures).toEqual([]);
      expect(output.workflows).toEqual([{
        name: 'handle-request',
        filePath: cloud.file('src/workflows/handle-request.ts'),
        upgradePolicy: 'PINNED',
        defaultCategory: null,
        stateSchema: { type: 'object', properties: { message: { type: 'string' }, category: { type: 'string' } }, required: ['message'], additionalProperties: false },
        steps: [
          {
            key: 'classify',
            kind: 'task',
            task: 'classify',
            input: { kind: 'object', schema: message, isComplete: true },
            output: { kind: 'object', schema: { type: 'object', properties: { category: { type: 'string' } }, required: ['category'], additionalProperties: false }, isComplete: true },
          },
          { key: 'first', ...notify },
          { key: 'second', ...notify },
          { key: 'helper', kind: 'unknown-class', className: 'Helper' },
        ],
        starts: ['classify'],
        rows: [
          { ...onSuccess, from: ['classify'], target: { kind: 'step', key: 'first' }, condition: { kind: 'recorded', node: { kind: 'compare', path: ['category'], operator: 'eq', value: 'order' } } },
          { ...onSuccess, from: ['classify'], target: { kind: 'step', key: 'second' }, condition: { kind: 'recorded', node: { kind: 'always' } } },
          { ...onSuccess, from: ['first', 'second', 'helper'], target: { kind: 'end' }, condition: { kind: 'recorded', node: { kind: 'always' } } },
        ],
        triggers: [],
        opening: {},
      }]);
    });

    it('reads how the attempts of a step go and what follows a failure, also a number that JSON does not hold', async () => {
      const cloud = scaffoldWorkflow([
        "  readonly steps = { classify: WaldeStep.of(ReadRequest).timeout('2m').retry(Retry.exponential(3, '5s')), notify: WaldeStep.of(NotifyOwner).retry(Retry.exponential(NaN, '1 minute' as '1m')) };",
        '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
        '    return [',
        '      WaldeTransition.start(steps.classify),',
        '      WaldeTransition.from(steps.classify, steps.notify).toEnd(),',
        '      WaldeTransition.from(steps.classify).onTimeout().to(steps.notify),',
        '      WaldeTransition.fromAny().onFailure().to(steps.notify),',
        '    ];',
        '  }',
      ]);
      const file = cloud.file('src/workflows/handle-request.ts');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('import { WaldeStep,', 'import { Retry, WaldeStep,'));
      const output = await run(cloud);

      expect(output.failures).toEqual([]);
      expect(output.workflows![0].steps).toMatchObject([
        { key: 'classify', timeout: { value: 120, given: '"2m"' }, retry: { kind: 'exponential', retries: { value: 3, given: '3' }, firstDelay: { value: 5, given: '"5s"' } } },
        { key: 'notify', retry: { kind: 'exponential', retries: { value: null, given: 'NaN' }, firstDelay: { value: null, given: '"1 minute"' } } },
      ]);
      expect(output.workflows![0].steps[1]).not.toHaveProperty('timeout');
      expect(output.workflows![0].rows.map(({ from, isForAny, on }) => ({ from, isForAny, on }))).toEqual([
        { from: ['classify', 'notify'], isForAny: false, on: 'success' },
        { from: ['classify'], isForAny: false, on: 'timeout' },
        { from: [], isForAny: true, on: 'failure' },
      ]);
    });

    it('reads what starts a workflow, and which fields introduce its case', async () => {
      const cloud = scaffoldWorkflow([
        '  readonly triggers = [',
        "    WaldeTrigger.event('received', WaldeEvent.define({ name: 'request.received', payload: z.object({ message: z.string() }) })),",
        "    WaldeTrigger.schedule('daily', WaldeSchedule.daily().at('08:00').inTimeZone('Europe/Rome').withInput({ message: 'Check' })),",
        '  ];',
        '  readonly opening = { intent: (s: any) => s.message, title: (s: any) => s.category ?? s.message };',
        '  readonly steps = { classify: WaldeStep.of(ReadRequest) };',
        '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
        '    return [WaldeTransition.start(steps.classify), WaldeTransition.from(steps.classify).toEnd()];',
        '  }',
      ]);
      const file = cloud.file('src/workflows/handle-request.ts');
      fs.writeFileSync(file, fs.readFileSync(file, 'utf8').replace('import { WaldeStep,', 'import { WaldeEvent, WaldeSchedule, WaldeTrigger, WaldeStep,'));
      const output = await run(cloud);

      expect(output.failures).toEqual([]);
      expect(output.workflows![0].triggers).toEqual([
        {
          kind: 'event', id: 'received', name: 'request.received',
          payload: { kind: 'object', schema: { type: 'object', properties: { message: { type: 'string' } }, required: ['message'], additionalProperties: false }, isComplete: true },
        },
        {
          kind: 'schedule', id: 'daily', schedule: { type: 'daily', at: '08:00', timeZone: 'Europe/Rome' },
          input: { message: 'Check' }, state: { message: 'Check' }, issues: null,
        },
      ]);
      expect(output.workflows![0].opening).toEqual({ intent: { kind: 'field', path: ['message'] }, title: { kind: 'fallback', path: ['category'] } });
    });

    it('finds the class of an agent step and that of the categories in one workflow', async () => {
      const cloud = scaffoldCloudPackage({
        'src/agents/support.ts': "import { WaldeAgent } from '@walde.ai/sdk';\nexport class Support extends WaldeAgent { readonly instructions = 'You help.'; }\n",
        'src/agents/support-mail.ts': [
          "import { WaldeAgentProfile, WaldeRuntime } from '@walde.ai/sdk';",
          "import { Support } from './support';",
          'export class SupportMail extends WaldeAgentProfile {',
          '  readonly agent = Support;',
          "  readonly model = 'anthropic/claude-opus-5-5';",
          "  readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });",
          '}',
        ].join('\n'),
        'src/steps/classify-mail.ts': [
          "import { WaldeAgentStep } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          "import { SupportMail } from '../agents/support-mail';",
          'export class ClassifyMail extends WaldeAgentStep<{ message: string }, { category: string }> {',
          '  readonly inputSchema = z.object({ message: z.string() });',
          '  readonly outputSchema = z.object({ category: z.string() });',
          '  readonly agent = SupportMail;',
          "  readonly goal = 'Classify the mail.';",
          '}',
        ].join('\n'),
        'src/cases/categories.ts': [
          "import { WaldeCaseCategories } from '@walde.ai/sdk';",
          "export class RequestCategories extends WaldeCaseCategories { readonly paths = ['orders'] as const; }",
        ].join('\n'),
        'src/tasks/classify.ts': stepTask('Classify', '{}'),
        'src/workflows/handle-mail.ts': [
          "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          "import { RequestCategories } from '../cases/categories';",
          "import { ClassifyMail } from '../steps/classify-mail';",
          "import { Classify } from '../tasks/classify';",
          'const StateSchema = z.object({ message: z.string(), category: z.string().optional() });',
          'type State = z.infer<typeof StateSchema>;',
          'export class HandleMailWorkflow extends WaldeWorkflow<State> {',
          '  static readonly stateSchema = StateSchema;',
          '  static readonly categories = RequestCategories;',
          "  static readonly defaultCategory = 'orders';",
          '  readonly steps = { agent: WaldeStep.of(ClassifyMail), task: WaldeStep.of(Classify) };',
          '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
          '    return [WaldeTransition.start(steps.agent), WaldeTransition.from(steps.agent).to(steps.task), WaldeTransition.from(steps.task).toEnd()];',
          '  }',
          '}',
        ].join('\n'),
      });
      linkZod(cloud.rootDir);
      const output = await runnerWithTimeout(20_000).run({
        taskFilePaths: [{ filePath: cloud.file('src/tasks/classify.ts'), sourceKind: 'tasks' }],
        storeFilePaths: [],
        userPoolFilePaths: [],
        agentFilePaths: ['src/agents/support.ts', 'src/agents/support-mail.ts'].map(cloud.file),
        stepFilePaths: [cloud.file('src/steps/classify-mail.ts')],
        caseCategoriesFilePaths: [cloud.file('src/cases/categories.ts')],
        workflowFilePaths: [cloud.file('src/workflows/handle-mail.ts')],
        storesDirectoryPath: cloud.storesDir,
      });

      expect(output.failures).toEqual([]);
      expect(output.workflows).toMatchObject([{
        name: 'handle-mail',
        defaultCategory: 'orders',
        steps: [{ key: 'agent', kind: 'agent', task: 'walde-step-classify-mail' }, { key: 'task', kind: 'task', task: 'classify' }],
      }]);
    });

    it('answers a callback step as a task, and its place in a workflow with the schema of its answer', async () => {
      const step = (className: string, members: string): string => [
        "import { WaldeCallbackStep, type WaldeCompletionToken } from '@walde.ai/sdk';",
        "import { z } from 'zod';",
        `export class ${className} extends WaldeCallbackStep<{ message: string }, { category: string }> {`,
        '  readonly inputSchema = z.object({ message: z.string() });',
        `  ${members}`,
        '  async send(_input: { message: string }, _token: WaldeCompletionToken): Promise<void> {}',
        '}',
      ].join('\n');
      const cloud = scaffoldCloudPackage({
        'src/steps/ask-person.ts': step('AskPerson', "readonly outputSchema = z.object({ category: z.string().default('other') });"),
        'src/steps/ask-late.ts': step('AskLate', 'readonly outputSchema = z.object({ category: z.date() });'),
        'src/steps/classify.ts': step('Classify', 'readonly outputSchema = z.object({ category: z.string() });'),
        'src/tasks/classify.ts': stepTask('Classify', '{ category: z.string() }'),
        'src/workflows/handle-mail.ts': [
          "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          "import { AskPerson } from '../steps/ask-person';",
          'const StateSchema = z.object({ message: z.string(), category: z.string().optional() });',
          'type State = z.infer<typeof StateSchema>;',
          'export class HandleMailWorkflow extends WaldeWorkflow<State> {',
          '  static readonly stateSchema = StateSchema;',
          "  readonly steps = { ask: WaldeStep.of(AskPerson).timeout('7d') };",
          '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
          '    return [WaldeTransition.start(steps.ask), WaldeTransition.from(steps.ask).toEnd()];',
          '  }',
          '}',
        ].join('\n'),
      });
      linkZod(cloud.rootDir);
      const run = async (stepFiles: readonly string[], taskFiles: readonly string[] = []) => await runnerWithTimeout(20_000).run({
        taskFilePaths: taskFiles.map((file) => ({ filePath: cloud.file(file), sourceKind: 'tasks' })),
        storeFilePaths: [],
        userPoolFilePaths: [],
        stepFilePaths: stepFiles.map(cloud.file),
        workflowFilePaths: [cloud.file('src/workflows/handle-mail.ts')],
        storesDirectoryPath: cloud.storesDir,
      });

      const output = await run(['src/steps/ask-person.ts']);
      expect(output.failures).toEqual([]);
      expect(output.tasks).toMatchObject([{ name: 'ask-person', kind: 'callback', triggers: [], stepContract: STEP_CONTRACT_VERSION }]);
      expect(output.taskFiles).toEqual({ 'ask-person': cloud.file('src/steps/ask-person.ts') });
      expect(output.workflows).toMatchObject([{
        steps: [{ key: 'ask', kind: 'callback', task: 'ask-person', callback: { outputSchema: { type: 'object', properties: { category: { type: 'string', default: 'other' } } } } }],
      }]);

      const refused = await run(['src/steps/ask-person.ts', 'src/steps/ask-late.ts', 'src/steps/classify.ts'], ['src/tasks/classify.ts']);
      expect(refused.failures).toEqual([
        { file: cloud.file('src/steps/ask-late.ts'), message: expect.stringContaining('ask-late.ts: The outputSchema of the callback step "ask-late" cannot be written as JSON Schema: Date') },
        { file: cloud.file('src/tasks/classify.ts'), message: expect.stringContaining('both declare the task "classify"; a task name is the name of its file and belongs to one file.') },
      ]);
    });

    it('answers a human step as a task, and what it asks in the workflow that places it', async () => {
      const cloud = scaffoldCloudPackage({
        'src/steps/approve-refund.ts': [
          "import { WaldeHumanStep, WaldeUser, type WaldeHumanQuestion } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          'export class ApproveRefund extends WaldeHumanStep<{ message: string }, { decision: string }> {',
          '  readonly inputSchema = z.object({ message: z.string() });',
          "  readonly outputSchema = z.object({ decision: z.enum(['approve', 'reject']) });",
          "  readonly channels = ['whatsapp'] as const;",
          "  readonly choices = { approve: 'Approve', reject: 'Reject' };",
          "  readonly reply = { decision: 'answer' } as const;",
          '  async ask({ message }: { message: string }): Promise<WaldeHumanQuestion> {',
          "    return { to: WaldeUser.email('anna@pizzeria.example'), text: message };",
          '  }',
          '}',
        ].join('\n'),
        'src/workflows/handle-mail.ts': [
          "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          "import { ApproveRefund } from '../steps/approve-refund';",
          'const StateSchema = z.object({ message: z.string(), decision: z.string().optional() });',
          'type State = z.infer<typeof StateSchema>;',
          'export class HandleMailWorkflow extends WaldeWorkflow<State> {',
          '  static readonly stateSchema = StateSchema;',
          "  readonly steps = { approve: WaldeStep.of(ApproveRefund).timeout('2d') };",
          '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
          '    return [WaldeTransition.start(steps.approve), WaldeTransition.from(steps.approve).toEnd()];',
          '  }',
          '}',
        ].join('\n'),
      });
      linkZod(cloud.rootDir);
      const output = await runnerWithTimeout(20_000).run({
        taskFilePaths: [],
        storeFilePaths: [],
        userPoolFilePaths: [],
        stepFilePaths: [cloud.file('src/steps/approve-refund.ts')],
        workflowFilePaths: [cloud.file('src/workflows/handle-mail.ts')],
        storesDirectoryPath: cloud.storesDir,
      });

      expect(output.tasks).toMatchObject([{ name: 'approve-refund', kind: 'human', triggers: [], stepContract: STEP_CONTRACT_VERSION }]);
      expect(output.taskFiles).toEqual({ 'approve-refund': cloud.file('src/steps/approve-refund.ts') });
      expect(output.failures).toEqual([]);
      expect(output.workflows).toMatchObject([{
        steps: [{
          ...{ key: 'approve', kind: 'human', task: 'approve-refund' },
          human: { channels: ['whatsapp'], choices: [{ key: 'approve', label: 'Approve' }, { key: 'reject', label: 'Reject' }], reply: { decision: 'answer' } },
        }],
      }]);
    });

    it('describes the reason of each escalation, also one that JSON does not hold', async () => {
      const cloud = scaffoldWorkflow([
        '  readonly steps = { classify: WaldeStep.of(ReadRequest) };',
        '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
        '    const from = WaldeTransition.from(steps.classify) as any;',
        '    return [',
        '      WaldeTransition.start(steps.classify),',
        '      from.toEscalate(),',
        '      from.toEscalate((s: State) => s.message),',
        "      from.toEscalate('A person must take over'),",
        '    ];',
        '  }',
      ]);
      const output = await run(cloud);

      expect(output.failures).toEqual([]);
      expect(output.workflows[0]?.rows.map(({ target }) => target)).toEqual([
        { kind: 'escalate', reason: { kind: 'missing' } },
        { kind: 'escalate', reason: { kind: 'not-text', type: 'function' } },
        { kind: 'escalate', reason: { kind: 'text', text: 'A person must take over' } },
      ]);
    });

    describe('with version classes', () => {
      const versionsFile = (...names: readonly string[]): string => [
        "import { WaldeWorkflowVersion } from '@walde.ai/sdk';",
        "import { z } from 'zod';",
        'const Old = z.object({ message: z.string() });',
        "const New = z.object({ message: z.string(), category: z.string().default('other') });",
        "class FlowV2 extends WaldeWorkflowVersion { static readonly version = '2'; static readonly stateSchema = New; }",
        "class FlowV1 extends WaldeWorkflowVersion { static readonly version = '1'; static readonly stateSchema = Old;",
        "  static upgrade(state: z.infer<typeof Old>): z.infer<typeof New> { return { ...state, category: 'other' }; } }",
        `export { ${names.join(', ')} };`,
      ].join('\n');
      const scaffoldVersions = (versions: string, imported: string): ScaffoldedCloudPackage => scaffoldWorkflow([
        '  static readonly versions = WaldeWorkflow.versions(FlowV2, FlowV1);',
        '  readonly steps = { classify: WaldeStep.of(ReadRequest) };',
        '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
        '    return [WaldeTransition.start(steps.classify), WaldeTransition.from(steps.classify).toEnd()];',
        '  }',
      ], { versions, imported });
      const versionsFilesOf = (cloud: ScaffoldedCloudPackage) => ({ workflowVersionsFilePaths: [cloud.file('src/workflows/handle-request.versions.ts')] });

      it('reads the chain from the workflow and its versions file', async () => {
        const cloud = scaffoldVersions(versionsFile('FlowV1', 'FlowV2'), './handle-request.versions');
        const output = await run(cloud, versionsFilesOf(cloud));

        expect(output.failures).toEqual([]);
        expect(output.workflows).toMatchObject([{
          stateSchema: { properties: { category: { default: 'other' } } },
          versions: [{ version: '2', exportName: 'FlowV2', renamedSteps: {} }, { version: '1', exportName: 'FlowV1', stateSchema: { properties: { message: { type: 'string' } } }, renamedSteps: {} }],
        }]);
      });

      it.each([
        ['also when the versions file has a class of that name', versionsFilesOf],
        ['also when the project has no versions file', () => ({})],
      ])('refuses a class that the workflow takes from another file, %s', async (_case, filesOf) => {
        const cloud = scaffoldVersions(versionsFile('FlowV1', 'FlowV2'), '../domain/helper');
        fs.writeFileSync(cloud.file('src/domain/helper.ts'), versionsFile('FlowV1', 'FlowV2'), 'utf-8');
        const file = cloud.file('src/workflows/handle-request.ts');

        expect((await run(cloud, filesOf(cloud))).failures).toEqual([{
          file,
          message: `The workflow file "${file}" uses the version class "FlowV2", which "handle-request.versions.ts" does not export.`,
        }]);
      });
    });

    it('reports a workflow file that breaks a rule, and one that throws when it loads', async () => {
      const cloud = scaffoldWorkflow([
        '  readonly steps = { classify: WaldeStep.of(ReadRequest) };',
        "  transitions(): never { throw new Error('No table yet'); }",
      ]);
      const filePath = cloud.file('src/workflows/handle-request.ts');
      const broken = await run(cloud);
      fs.writeFileSync(filePath, "throw new Error('Not today.');\nexport {};\n", 'utf-8');
      const throwing = await run(cloud);

      expect(broken.workflows).toEqual([]);
      expect(broken.failures).toEqual([{ file: filePath, message: `The workflow file "${filePath}" could not be compiled: No table yet.` }]);
      expect(throwing.failures).toEqual([{ file: filePath, message: `The workflow file "${filePath}" could not be compiled: Not today.` }]);
    });
  });

  it('reads each WhatsApp template by its file, and reports one that breaks a rule', async () => {
    const template = (name: string, body: string): string => [
      "import { WaldeWhatsAppTemplate } from '@walde.ai/sdk';",
      `export class ${name} extends WaldeWhatsAppTemplate {`,
      '  static readonly category = WaldeWhatsAppTemplate.UTILITY;',
      "  static readonly variables = { order: '4821' };",
      `  static readonly body = { en: '${body}' };`,
      '}',
    ].join('\n');
    const cloud = scaffoldCloudPackage({
      'src/templates/order-ready.ts': template('OrderReady', 'Your order {{order}} is ready.'),
      'src/templates/order-late.ts': template('OrderLate', 'Your order is late.'),
    });
    const [ready, late] = ['src/templates/order-ready.ts', 'src/templates/order-late.ts'].map(cloud.file);
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], whatsappTemplateFilePaths: [ready, late], storesDirectoryPath: cloud.storesDir,
    });

    expect(output.whatsappTemplates).toEqual([
      { name: 'order-ready', category: 'UTILITY', variables: [{ name: 'order', example: '4821' }], bodies: [{ language: 'en', body: 'Your order {{order}} is ready.' }] },
    ]);
    expect(output.failures).toEqual([{ file: late, message: expect.stringContaining('The template "OrderLate" has a text in "en" that does not use the variable "order"; every text uses all of them.') }]);
  });

  describe('case categories', () => {
    const CATEGORIES = [
      "import { WaldeCaseCategories } from '@walde.ai/sdk';",
      'export class RequestCategories extends WaldeCaseCategories {',
      "  readonly paths = ['orders/new', 'orders'] as const;",
      '}',
    ].join('\n');

    const run = async (cloud: ScaffoldedCloudPackage, files: { categories: readonly string[]; workflows?: readonly string[] }) => await runnerWithTimeout(20_000).run({
      taskFilePaths: [{ filePath: cloud.file('src/tasks/daily-digest.ts'), sourceKind: 'tasks' }],
      storeFilePaths: [],
      userPoolFilePaths: [],
      caseCategoriesFilePaths: files.categories.map(cloud.file),
      workflowFilePaths: (files.workflows ?? []).map(cloud.file),
      storesDirectoryPath: cloud.storesDir,
    });

    it('answers the paths in the order of the project, and none without a file', async () => {
      const cloud = scaffoldCloudPackage({ 'src/tasks/daily-digest.ts': PLAIN_TASK, 'src/cases/categories.ts': CATEGORIES });

      expect(await run(cloud, { categories: ['src/cases/categories.ts'] })).toMatchObject({ caseCategories: ['orders/new', 'orders'], failures: [] });
      expect(await run(cloud, { categories: [] })).toMatchObject({ caseCategories: [], failures: [] });
    });

    it('loads the file after the tasks and before the workflows', async () => {
      const cloud = scaffoldCloudPackage({
        'src/tasks/daily-digest.ts': `${PLAIN_TASK}(globalThis as any).loaded = 'task';\n`,
        'src/cases/categories.ts': `${CATEGORIES}\n(globalThis as any).loaded += ', categories';\n`,
        'src/workflows/order.ts': "throw new Error((globalThis as any).loaded);\nexport {};\n",
      });
      const output = await run(cloud, { categories: ['src/cases/categories.ts'], workflows: ['src/workflows/order.ts'] });

      expect(output.failures).toEqual([
        { file: cloud.file('src/workflows/order.ts'), message: expect.stringContaining('could not be compiled: task, categories.') },
      ]);
    });

    it('knows the class of the file by identity when a workflow names it, also through an index', async () => {
      const workflowIn = (name: string, source: string): string => [
        "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
        "import { z } from 'zod';",
        source,
        `export class ${name}Workflow extends WaldeWorkflow<{ message: string }> {`,
        '  static readonly stateSchema = z.object({ message: z.string() });',
        '  static readonly categories = RequestCategories;',
        "  static readonly defaultCategory = 'orders/new';",
        '  readonly steps = {};',
        '  transitions(): readonly WaldeTransition<{ message: string }>[] { return []; }',
        '}',
        '',
      ].join('\n');
      const cloud = scaffoldCloudPackage({
        'src/tasks/daily-digest.ts': PLAIN_TASK,
        'src/cases/categories.ts': CATEGORIES,
        'src/cases/index.ts': "export { RequestCategories } from './categories';\n",
        'src/workflows/order.ts': workflowIn('Order', "import { RequestCategories } from '../cases/categories';"),
        'src/workflows/refund.ts': workflowIn('Refund', "import { RequestCategories } from '../cases';"),
        'src/workflows/return.ts': workflowIn('Return', CATEGORIES.replace('export class', 'class')),
      });
      fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), cloud.file('node_modules/zod'), 'dir');
      const output = await run(cloud, { categories: ['src/cases/categories.ts'], workflows: ['src/workflows/order.ts', 'src/workflows/refund.ts', 'src/workflows/return.ts'] });

      expect(output.workflows.map(({ name, defaultCategory }) => [name, defaultCategory])).toEqual([['order', 'orders/new'], ['refund', 'orders/new']]);
      expect(output.failures).toEqual([{
        file: cloud.file('src/workflows/return.ts'),
        message: `The workflow file "${cloud.file('src/workflows/return.ts')}" declares categories that are not the class exported by dev/cloud/src/cases/categories.ts.`,
      }]);
    });

    it('reports a file that breaks a rule, one that throws when it loads, and one of another name', async () => {
      const cloud = scaffoldCloudPackage({
        'src/tasks/daily-digest.ts': PLAIN_TASK,
        'src/cases/categories.ts': CATEGORIES.replace("'orders/new'", "'Orders'"),
        'src/cases/category.ts': "throw new Error('Not today.');\nexport {};\n",
      });
      const [categories, category] = ['src/cases/categories.ts', 'src/cases/category.ts'].map(cloud.file);
      const broken = await run(cloud, { categories: ['src/cases/categories.ts', 'src/cases/category.ts'] });
      fs.writeFileSync(categories, "throw new Error('Not today.');\nexport {};\n", 'utf-8');
      const throwing = await run(cloud, { categories: ['src/cases/categories.ts'] });

      expect(broken.caseCategories).toEqual([]);
      expect(broken.failures).toEqual([
        { file: categories, message: expect.stringContaining(`The case categories file "${categories}" declares the invalid path "Orders";`) },
        { file: category, message: `The file "${category}" is not read; dev/cloud/src/cases holds only categories.ts.` },
      ]);
      expect(throwing.failures).toEqual([{ file: categories, message: `The case categories file "${categories}" could not be read: Not today.` }]);
    });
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

  describe.each([
    { directory: 'agents', input: 'agentFilePaths', base: 'WaldeAgent', refusal: 'declares an agent, and the @walde.ai/sdk installed in dev/cloud does not support agents. Update the package and push again.' },
    { directory: 'agents', input: 'agentFilePaths', base: 'WaldeAgentProfile', refusal: 'declares an agent, and the @walde.ai/sdk installed in dev/cloud does not support agents. Update the package and push again.' },
    { directory: 'steps', input: 'stepFilePaths', base: 'WaldeAgentStep', refusal: 'declares an agent step, and the @walde.ai/sdk installed in dev/cloud does not support agent steps. Update the package and push again.' },
    { directory: 'steps', input: 'stepFilePaths', base: 'WaldeCallbackStep', refusal: 'declares a callback step, and the @walde.ai/sdk installed in dev/cloud does not support callback steps. Update the package and push again.' },
    { directory: 'connectors', input: 'connectorFilePaths', base: 'WaldeConnector', refusal: 'declares a connector, and the @walde.ai/sdk installed in dev/cloud does not support connectors. Update the package and push again.' },
    { directory: 'workflows', input: 'workflowFilePaths', base: 'WaldeWorkflow', refusal: 'declares a workflow, and the @walde.ai/sdk installed in dev/cloud does not support workflows. Update the package and push again.' },
    { directory: 'cases', input: 'caseCategoriesFilePaths', base: 'WaldeCaseCategories', refusal: 'declares case categories, and the @walde.ai/sdk installed in dev/cloud does not support case categories. Update the package and push again.' },
    { directory: 'templates', input: 'whatsappTemplateFilePaths', base: 'WaldeWhatsAppTemplate', refusal: 'declares a WhatsApp template, and the @walde.ai/sdk installed in dev/cloud does not support WhatsApp templates. Update the package and push again.' },
  ] as const)('the $directory directory with an SDK that has no reader for $base', ({ directory, input, base, refusal }) => {
    const runWith = async (source: string | null): Promise<{ file: string; run: Promise<CloudDescriptorRunOutput> }> => {
      const cloud = scaffoldCloudPackage({
        'src/tasks/status-api.ts': DEFAULT_SILENT_API,
        ...(source === null ? {} : { [`src/${directory}/first.ts`]: source }),
      });
      installOlderSdk(cloud);
      const file = cloud.file(`src/${directory}/first.ts`);
      return {
        file,
        run: runnerWithTimeout(20_000).run({
          taskFilePaths: [{ filePath: cloud.file('src/tasks/status-api.ts'), sourceKind: 'tasks' }],
          storeFilePaths: [],
          storesDirectoryPath: cloud.storesDir,
          userPoolFilePaths: [],
          [input]: source === null ? [] : [file],
        }),
      };
    };

    it('leaves out a helper of the project, unread', async () => {
      const output = await (await runWith('await Promise.resolve();\nexport const helper = 1;\n')).run;

      expect(output.failures).toEqual([]);
      expect(output.unreadDirectories).toEqual([directory]);
      expect(output.tasks.map(({ name }) => name)).toEqual(['status-api']);
    });

    it('refuses a declaration', async () => {
      const { file, run } = await runWith(`import { ${base} } from '@walde.ai/sdk';\nexport class First extends ${base} {}\n`);

      await expect(run).rejects.toThrow(`The file "${file}" ${refusal}`);
    });

    it('reports nothing without files', async () => {
      const output = await (await runWith(null)).run;

      expect(output.failures).toEqual([]);
      expect(output.unreadDirectories).toEqual([]);
    });
  });

  it('leaves the workflows directory unread when all it holds is a versions file', async () => {
    const cloud = scaffoldCloudPackage({
      'src/workflows/order.versions.ts': "import { WaldeWorkflowVersion } from '@walde.ai/sdk';\nexport class First extends WaldeWorkflowVersion {}\n",
    });
    installOlderSdk(cloud);
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], workflowVersionsFilePaths: [cloud.file('src/workflows/order.versions.ts')], storesDirectoryPath: cloud.storesDir, userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([]);
    expect(output.unreadDirectories).toEqual(['workflows']);
  });

  describe('with the SDK of release 2, which has agents and connectors and no steps', () => {
    const { exports: exported } = JSON.parse(fs.readFileSync(path.join(SDK_PACKAGE_ROOT, 'src/__fixtures__/published-sdks/release-2.json'), 'utf-8')) as { exports: string };
    const ADVICE = ' The @walde.ai/sdk installed in dev/cloud is older than this CLI. If the file uses something newer, update @walde.ai/sdk in the project and push it again.';

    /** The built SDK with what release 2 exports, and with its answer for the flags of a connector's tool. */
    const scaffold = (files: Record<string, string>): ScaffoldedCloudPackage => {
      const cloud = scaffoldCloudPackage({ 'src/connectors/stripe/SKILL.md': '---\nname: stripe\ndescription: Refunds payments.\n---\nLook it up.\n', ...files });
      installOlderSdk(cloud);
      fs.writeFileSync(cloud.file('node_modules/@walde.ai/sdk/index.js'), [
        `const sdk = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
        `const release2 = Object.fromEntries(${JSON.stringify(exported.split(' '))}.map((name) => [name, sdk[name]]));`,
        'module.exports = { ...release2, readConnectorModule: (...args) => {',
        '  const descriptor = sdk.readConnectorModule(...args);',
        '  return { ...descriptor, tools: descriptor.tools.map((tool) => ({ ...tool, oncePerStep: false, readOnly: false })) };',
        '} };',
        '',
      ].join('\n'), 'utf-8');
      linkZod(cloud.rootDir);
      return cloud;
    };
    const run = async (cloud: ScaffoldedCloudPackage, input: Partial<CloudDescriptorRunInput>): Promise<CloudDescriptorRunOutput> => await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: cloud.storesDir, ...input,
    });

    it('reads a connector whose tools declare neither flag', async () => {
      const cloud = scaffold({ 'src/connectors/stripe.ts': CONNECTOR });
      const output = await run(cloud, { connectorFilePaths: [cloud.file('src/connectors/stripe.ts')] });

      expect(output.failures).toEqual([]);
      expect(output.connectors).toHaveLength(1);
    });

    it.each(['oncePerStep', 'readOnly'])('refuses a tool with %s, which the reader would answer as false', async (flag) => {
      const cloud = scaffold({ 'src/connectors/stripe.ts': CONNECTOR.replace("description: 'Lists prices.',", `description: 'Lists prices.', ${flag}: true,`) });
      const file = cloud.file('src/connectors/stripe.ts');
      const output = await run(cloud, { connectorFilePaths: [file] });

      expect(output.failures).toEqual([{ file, message: `The @walde.ai/sdk installed in dev/cloud is too old to read "${file}". Update the package and push again.` }]);
      expect(output.connectors).toEqual([]);
    });

    it('adds what to do to the refusal of an agent with a note tool', async () => {
      const cloud = scaffold({ 'src/agents/support.ts': [
        "import { WaldeAgent, WaldeInbox, WaldeUser } from '@walde.ai/sdk';",
        "export class Support extends WaldeAgent { readonly instructions = 'You help.'; readonly tools = [WaldeInbox.note({ to: WaldeUser.root() })]; }",
      ].join('\n') });
      const output = await run(cloud, { agentFilePaths: [cloud.file('src/agents/support.ts')] });

      expect(output.failures).toHaveLength(1);
      expect(output.failures[0].message).toBe(`${cloud.file('src/agents/support.ts')}: agent "support" cannot be created: Cannot read properties of undefined (reading 'note').${ADVICE}`);
    });
  });

  it('refuses a callback step with an SDK that reads steps and has none of that kind, and says to update it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/steps/ask-person.ts': "import { WaldeCallbackStep } from '@walde.ai/sdk';\nexport class AskPerson extends WaldeCallbackStep {}\n",
    });
    installOlderSdk(cloud);
    fs.writeFileSync(cloud.file('node_modules/@walde.ai/sdk/index.js'), [
      `const { WaldeCallbackStep, ...sdk } = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
      'module.exports = sdk;',
      '',
    ].join('\n'), 'utf-8');
    const file = cloud.file('src/steps/ask-person.ts');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], stepFilePaths: [file], storesDirectoryPath: cloud.storesDir, userPoolFilePaths: [],
    });

    expect(output.unreadDirectories).toEqual([]);
    expect(output.failures).toEqual([{ file, message: expect.stringContaining('The @walde.ai/sdk installed in dev/cloud is older than this CLI.') }]);
  });

  describe('a loop, with an SDK that reads workflows and callback steps and knows no loops', () => {
    /** Its `WaldeStep` has no `forEach`, and its reader says nothing of a loop. */
    const OLDER_SDK = [
      `const { WaldeStep, readWorkflowModule, ...sdk } = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
      'module.exports = {',
      '  ...sdk,',
      '  WaldeStep: { of: (task) => WaldeStep.of(task) },',
      '  readWorkflowModule: (...args) => { const source = readWorkflowModule(...args); return { ...source, steps: source.steps.map(({ loop, ...step }) => step) }; },',
      '};',
      '',
    ].join('\n');
    const runWith = async (stepOf: string, imports: readonly string[] = []) => {
      const cloud = scaffoldCloudPackage({
        'src/tasks/classify.ts': [
          "import { WaldeTask } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          'export class Classify extends WaldeTask<unknown, unknown> {',
          '  readonly inputSchema = z.object({});',
          '  readonly outputSchema = z.object({});',
          '  async handler(): Promise<unknown> { return {}; }',
          '}',
        ].join('\n'),
        'src/workflows/handle-mail.ts': [
          "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          "import { Classify } from '../tasks/classify';",
          ...imports,
          'const StateSchema = z.object({ mails: z.array(z.object({ id: z.string() })) });',
          'export class HandleMailWorkflow extends WaldeWorkflow<z.infer<typeof StateSchema>> {',
          '  static readonly stateSchema = StateSchema;',
          `  readonly steps = { classify: ${stepOf} };`,
          '  transitions(steps: typeof this.steps) { return [WaldeTransition.start(steps.classify), WaldeTransition.from(steps.classify).toEnd()]; }',
          '}',
        ].join('\n'),
      });
      linkZod(cloud.rootDir);
      installOlderSdk(cloud);
      fs.writeFileSync(cloud.file('node_modules/@walde.ai/sdk/index.js'), OLDER_SDK, 'utf-8');
      const file = cloud.file('src/workflows/handle-mail.ts');
      const output = await runnerWithTimeout(20_000).run({
        taskFilePaths: [{ filePath: cloud.file('src/tasks/classify.ts'), sourceKind: 'tasks' }],
        storeFilePaths: [], userPoolFilePaths: [], workflowFilePaths: [file], storesDirectoryPath: cloud.storesDir,
      });
      return { file, output };
    };

    it('is refused with the advice to update the SDK', async () => {
      const { file, output } = await runWith('WaldeStep.forEach((s) => s.mails, Classify)');

      expect(output.workflows).toEqual([]);
      expect(output.failures).toEqual([{ file, message: expect.stringMatching(/forEach is not a function.*The @walde\.ai\/sdk installed in dev\/cloud is older than this CLI\. .*update @walde\.ai\/sdk in the project/) }]);
    });

    it('never becomes a step that runs once, when a newer copy of the SDK built it', async () => {
      const { file, output } = await runWith('Newer.forEach((s) => s.mails, Classify)', [`import { WaldeStep as Newer } from ${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))};`]);

      expect(output.workflows).toEqual([]);
      expect(output.failures).toEqual([{ file, message: `The @walde.ai/sdk installed in dev/cloud is too old to read "${file}". Update the package and push again.` }]);
    });

    it('does not keep a workflow without one from the push', async () => {
      const { output } = await runWith('WaldeStep.of(Classify)');

      expect(output.failures).toEqual([]);
      expect(output.workflows).toMatchObject([{ name: 'handle-mail', steps: [{ key: 'classify' }] }]);
    });
  });

  it('reads a workflow that an agent starts for a person who asks for it', async () => {
    const cloud = scaffoldCloudPackage({
      'src/workflows/reserve.ts': [
        "import { WaldeStep, WaldeTransition, WaldeTrigger, WaldeWorkflow } from '@walde.ai/sdk';",
        "import { z } from 'zod';",
        'const StateSchema = z.object({ people: z.number() });',
        'type State = z.infer<typeof StateSchema>;',
        'export class ReserveWorkflow extends WaldeWorkflow<State> {',
        '  static readonly stateSchema = StateSchema;',
        "  readonly triggers = [WaldeTrigger.conversation('reserve-by-chat', {",
        "    title: 'Table reservation', description: 'Reserves a table.', input: z.object({ people: z.number() }), timeZone: 'Europe/Rome', confirm: true,",
        '  })];',
        "  readonly steps = { pause: WaldeStep.wait('1d') };",
        '  transitions(steps: typeof this.steps): readonly WaldeTransition<State>[] {',
        '    return [WaldeTransition.start(steps.pause), WaldeTransition.from(steps.pause).toEnd()];',
        '  }',
        '}',
      ].join('\n'),
    });
    linkZod(cloud.rootDir);
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], workflowFilePaths: [cloud.file('src/workflows/reserve.ts')], storesDirectoryPath: cloud.storesDir,
    });

    expect(output.failures).toEqual([]);
    expect(output.workflows).toMatchObject([{ triggers: [{ id: 'reserve-by-chat', kind: 'conversation', title: 'Table reservation', timeZone: 'Europe/Rome', confirm: true }] }]);
  });

  it('says to update an SDK that knows loops and no WhatsApp commands, when a workflow has one', async () => {
    const cloud = scaffoldCloudPackage({
      'src/workflows/handle-mail.ts': [
        "import { WaldeTrigger, WaldeWorkflow } from '@walde.ai/sdk';",
        "import { z } from 'zod';",
        'export class HandleMailWorkflow extends WaldeWorkflow<unknown> {',
        '  static readonly stateSchema = z.object({});',
        "  readonly triggers = [WaldeTrigger.whatsapp('order')];",
        '  readonly steps = {};',
        '  transitions() { return []; }',
        '}',
      ].join('\n'),
    });
    linkZod(cloud.rootDir);
    installOlderSdk(cloud);
    fs.writeFileSync(cloud.file('node_modules/@walde.ai/sdk/index.js'), [
      `const { WaldeTrigger: { whatsapp, ...WaldeTrigger }, ...sdk } = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
      'module.exports = { ...sdk, WaldeTrigger };',
      '',
    ].join('\n'), 'utf-8');
    const file = cloud.file('src/workflows/handle-mail.ts');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], workflowFilePaths: [file], storesDirectoryPath: cloud.storesDir,
    });

    expect(output.workflows).toEqual([]);
    expect(output.failures).toEqual([{ file, message: expect.stringMatching(/whatsapp is not a function.*The @walde\.ai\/sdk installed in dev\/cloud is older than this CLI\. /) }]);
  });

  describe('a step that waits, with an SDK that knows loops and no waits', () => {
    const runWith = async (step: string) => {
      const cloud = scaffoldCloudPackage({
        'src/workflows/remind.ts': [
          "import { WaldeStep, WaldeTransition, WaldeWorkflow } from '@walde.ai/sdk';",
          "import { z } from 'zod';",
          'export class RemindWorkflow extends WaldeWorkflow<unknown> {',
          '  static readonly stateSchema = z.object({});',
          `  readonly steps = { pause: ${step} };`,
          '  transitions(steps: typeof this.steps) { return [WaldeTransition.start(steps.pause), WaldeTransition.from(steps.pause).toEnd()]; }',
          '}',
        ].join('\n'),
      });
      linkZod(cloud.rootDir);
      installOlderSdk(cloud);
      fs.writeFileSync(cloud.file('node_modules/@walde.ai/sdk/index.js'), [
        `const { WaldeStep, ...sdk } = require(${JSON.stringify(path.join(SDK_PACKAGE_ROOT, 'dist/node.js'))});`,
        'module.exports = { ...sdk, WaldeStep: { of: (task) => WaldeStep.of(task), forEach: (...args) => WaldeStep.forEach(...args) } };',
        '',
      ].join('\n'), 'utf-8');
      const file = cloud.file('src/workflows/remind.ts');
      const output = await runnerWithTimeout(20_000).run({
        taskFilePaths: [], storeFilePaths: [], userPoolFilePaths: [], workflowFilePaths: [file], storesDirectoryPath: cloud.storesDir,
      });
      return { file, output };
    };

    it.each(["wait('2d')", 'waitUntil((s) => s.pickupAt)'])('is refused as WaldeStep.%s with the advice to update the SDK', async (call) => {
      const { file, output } = await runWith(`WaldeStep.${call}`);

      expect(output.workflows).toEqual([]);
      expect(output.failures).toEqual([{ file, message: expect.stringMatching(/wait(Until)? is not a function.*The @walde\.ai\/sdk installed in dev\/cloud is older than this CLI\. .*update @walde\.ai\/sdk in the project/) }]);
    });
  });

  it('says to update an SDK that lacks a function the push calls, as 0.5.0 does', async () => {
    const cloud = scaffoldCloudPackage({ 'src/stores/leads.ts': DEFAULT_STORE });
    installOlderSdk(cloud);
    fs.appendFileSync(cloud.file('node_modules/@walde.ai/sdk/index.js'), 'delete module.exports.claimCloudName;\ndelete module.exports.readStoreModuleWithClass;\n');
    const file = cloud.file('src/stores/leads.ts');
    const output = await runnerWithTimeout(20_000).run({
      taskFilePaths: [], storeFilePaths: [file], storesDirectoryPath: cloud.storesDir, userPoolFilePaths: [],
    });

    expect(output.failures).toEqual([
      { file, message: `The @walde.ai/sdk installed in dev/cloud is too old to read "${file}". Update the package and push again.` },
    ]);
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
  });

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
      { name: 'daily-digest', kind: 'task', triggers: [], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME, stepContract: null },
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
      connectors: [],
      agents: [],
      agentProfiles: [],
      agentSteps: [],
      workflows: [],
      caseCategories: [],
      whatsappTemplates: [],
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
      { name: 'status-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'status-api' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME, stepContract: null },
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
      { name: 'status-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'status-api' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME, stepContract: null },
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
      { name: 'status-api', kind: 'api', triggers: [{ kind: 'http-api', routeName: 'status-api' }], permissions: [], auth: { mode: 'public', branches: [] }, environment: [], runtime: DEFAULT_RUNTIME, stepContract: null },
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
        stepContract: null,
      },
      {
        name: 'open-endpoint',
        kind: 'api',
        triggers: [{ kind: 'http-api', routeName: 'open-endpoint' }],
        permissions: [],
        auth: { mode: 'public', branches: [] },
        environment: [],
        runtime: DEFAULT_RUNTIME,
        stepContract: null,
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
