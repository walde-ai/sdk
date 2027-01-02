import { execFileSync } from 'child_process';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it } from 'vitest';

import { AGENT_CONTAINER_ENVIRONMENT } from '@/sdk/domain/entities/agent-container-environment';
import { agentTasksOf } from '@/sdk/domain/interactors/cloud/agent-tasks';
import { CheckAgentBundles } from '@/sdk/domain/interactors/cloud/check-agent-bundles';
import { ChildProcessAgentBundleLoader } from '@/sdk/infra/adapters/child-process-agent-bundle-loader';
import { ReadCloudDescriptor } from '@/sdk/domain/interactors/cloud/read-cloud-descriptor';
import type { CloudTaskBundle } from '@/sdk/domain/ports/out/bundle-builder';
import type { CloudDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import { BundleBuilder, MAX_BUNDLE_ENTRY_POINTS_PER_BUILD } from '@/sdk/infra/adapters/bundle-builder';
import { EsbuildCloudDescriptorRunner } from '@/sdk/infra/adapters/esbuild-cloud-descriptor-runner';

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const TEMP_ROOTS: string[] = [];
const BUILD_TIMEOUT_MS = 60_000;

const BUILDERS: BundleBuilder[] = [];

/** A builder whose finished bundles the end of the test removes. */
function bundleBuilder(params?: ConstructorParameters<typeof BundleBuilder>[0]): BundleBuilder {
  const builder = new BundleBuilder(params);
  BUILDERS.push(builder);
  return builder;
}

/** The example of the spec, with a class name a tool, a skill and an agent share. */
const PROJECT: Readonly<Record<string, string>> = {
  'src/stores/orders.ts': "import { WaldeStore } from '@walde.ai/sdk';\nexport class OrdersStore extends WaldeStore { static readonly partitionKey = 'id'; }",
  'src/tools/get-order-2.ts': [
    "import { WaldeTool } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    "import { OrdersStore } from '../stores/orders';",
    'export class GetOrder2 extends WaldeTool<{ id: string }, unknown> {',
    "  readonly description = 'Reads an order.';",
    '  readonly inputSchema = z.object({ id: z.string() });',
    '  readonly outputSchema = z.object({ id: z.string(), run: z.string() });',
    '  readonly permissions = [OrdersStore.grant().read()];',
    "  async handler(input: { id: string }) { this.context.logger.info('order.read'); return { id: input.id, run: this.context.run.id }; }",
    '}',
  ].join('\n'),
  'src/tools/support.ts': [
    "import { WaldeTool } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    'export class Support extends WaldeTool<object, string> {',
    "  readonly description = 'Asks for support.';",
    '  readonly inputSchema = z.object({});',
    '  readonly outputSchema = z.string();',
    "  async handler(): Promise<string> { throw new Error('table site-1-orders'); }",
    '}',
  ].join('\n'),
  'src/skills/support.ts': [
    "import { WaldeSkill } from '@walde.ai/sdk';",
    "import { Support as SupportTool } from '../tools/support';",
    "export class Support extends WaldeSkill { readonly tools = [SupportTool]; readonly files = [{ name: 'policy', text: 'Within 30 days.' }]; }",
  ].join('\n'),
  'src/skills/support/SKILL.md': '---\nname: support\ndescription: How to help.\n---\n\nRead `policy.md` and "${quotes}".\n',
  'src/agents/support.ts': [
    "import { WaldeAgent } from '@walde.ai/sdk';",
    "import { GetOrder2 } from '../tools/get-order-2';",
    "import { Support as SupportSkill } from '../skills/support';",
    'export class Support extends WaldeAgent {',
    "  readonly instructions = 'You help customers.';",
    '  readonly tools = [GetOrder2];',
    '  readonly skills = [SupportSkill];',
    '}',
  ].join('\n'),
  'src/agents/support-chat.ts': profileSource('SupportChat', 'anthropic/claude-opus-5-5', "{ name: 'Support', description: 'Answers questions.' }"),
};

function profileSource(className: string, model: string, chat: string): string {
  return [
    "import { WaldeAgentProfile, WaldeRuntime } from '@walde.ai/sdk';",
    "import { Support } from './support';",
    `export class ${className} extends WaldeAgentProfile {`,
    '  readonly agent = Support;',
    `  readonly model = '${model}';`,
    "  readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });",
    `  readonly chat = ${chat};`,
    '}',
  ].join('\n');
}

/** The project with an agent step that has a tool, a store and a schema of its own. */
const STEP_PROJECT: Readonly<Record<string, string>> = {
  ...PROJECT,
  'src/stores/customers.ts': "import { WaldeStore } from '@walde.ai/sdk';\nexport class CustomersStore extends WaldeStore { static readonly partitionKey = 'id'; }",
  'src/tools/find-customer.ts': [
    "import { WaldeTool } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    "import { CustomersStore } from '../stores/customers';",
    'export class FindCustomer extends WaldeTool<{ phone: string }, string> {',
    "  readonly description = 'Finds a customer.';",
    '  readonly inputSchema = z.object({ phone: z.string() });',
    '  readonly outputSchema = z.string();',
    '  readonly permissions = [CustomersStore.grant().read()];',
    "  async handler(input: { phone: string }): Promise<string> { return 'c-1 ' + input.phone; }",
    '}',
  ].join('\n'),
  'src/steps/classify.ts': [
    "import { WaldeAgentStep } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    "import { SupportChat } from '../agents/support-chat';",
    "import { FindCustomer } from '../tools/find-customer';",
    'export class Classify extends WaldeAgentStep<unknown, unknown> {',
    '  readonly inputSchema = z.object({ message: z.string().trim() });',
    "  readonly outputSchema = z.object({ kind: z.enum(['order', 'unclear']).default('unclear'), quantity: z.number() });",
    '  readonly agent = SupportChat;',
    "  readonly goal = 'Classify the request.';",
    '  readonly tools = [FindCustomer];',
    '}',
  ].join('\n'),
};

/** The project whose agent and whose step each allow a tool of one connector. */
const CONNECTOR_PROJECT: Readonly<Record<string, string>> = {
  ...STEP_PROJECT,
  'src/lib/stripe-client.ts': "export const refund = async (key: string) => ({ id: 'stripe-client-' + key });",
  'src/connectors/stripe.ts': [
    "import { WaldeConnector, WaldeEnv } from '@walde.ai/sdk';",
    "import { z } from 'zod';",
    "import { refund } from '../lib/stripe-client';",
    'export class Stripe extends WaldeConnector {',
    "  static readonly VERSION = 'v1';",
    '  readonly environment = { SHOP_PAYMENTS_KEY: WaldeEnv.secret() };',
    '  readonly tools = {',
    "    listPrices: this.tool({ description: 'Lists the prices.', inputSchema: z.object({}), outputSchema: z.object({}), handler: async () => ({}) }),",
    "    refundPayment: this.tool({ description: 'Refunds a payment.', inputSchema: z.object({}), outputSchema: z.object({ id: z.string() }), handler: async () => refund(this.env().SHOP_PAYMENTS_KEY) }),",
    '  };',
    '}',
  ].join('\n'),
  'src/connectors/stripe/SKILL.md': '---\nname: stripe\ndescription: Payments.\n---\nLook the payment up first.\n',
  'src/agents/support.ts': `import { Stripe } from '../connectors/stripe';\n${PROJECT['src/agents/support.ts'].replace('  readonly tools', "  readonly connectors = [Stripe.use().allow('listPrices')];\n  readonly tools")}`,
  'src/steps/classify.ts': `import { Stripe } from '../connectors/stripe';\n${STEP_PROJECT['src/steps/classify.ts'].replace('  readonly tools', "  readonly connectors = [Stripe.use().allow('refundPayment')];\n  readonly tools")}`,
};

/** Writes the project under a directory of its own and answers what the push reads and builds of it. */
async function push(files: Readonly<Record<string, string>>): Promise<{ descriptor: CloudDescriptor; bundles: CloudTaskBundle[]; root: string }> {
  const root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'walde-bundle-agent-spec-')));
  TEMP_ROOTS.push(root);
  fs.mkdirSync(path.join(root, 'node_modules/@walde.ai'), { recursive: true });
  fs.symlinkSync(SDK_PACKAGE_ROOT, path.join(root, 'node_modules/@walde.ai/sdk'), 'dir');
  fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), path.join(root, 'node_modules/zod'), 'dir');
  fs.writeFileSync(path.join(root, 'package.json'), JSON.stringify({ name: 'cloud', private: true }));
  for (const [relativePath, content] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, relativePath)), { recursive: true });
    fs.writeFileSync(path.join(root, relativePath), content);
  }
  const listed = (directory: string): string[] => Object.keys(files)
    .filter((file) => file.startsWith(`src/${directory}/`) && file.endsWith('.ts')).sort().map((file) => path.join(root, file));
  const descriptor = await new ReadCloudDescriptor(new EsbuildCloudDescriptorRunner({
    timeoutMs: BUILD_TIMEOUT_MS, nodeExecutablePath: process.execPath, temporaryRootDirectory: os.tmpdir(),
  })).execute({
    taskFilePaths: [], userPoolFilePaths: [], storesDirectoryPath: path.join(root, 'src/stores'),
    storeFilePaths: listed('stores'), toolFilePaths: listed('tools'), skillFilePaths: listed('skills'), agentFilePaths: listed('agents'), stepFilePaths: listed('steps'), connectorFilePaths: listed('connectors'),
  });
  const bundles = await bundleBuilder({ maxEntryPointsPerBuild: MAX_BUNDLE_ENTRY_POINTS_PER_BUILD }).build({
    siteId: 'site-1', tasks: [], userPoolFilePaths: [], agents: agentTasksOf(descriptor).map(({ bundle }) => bundle), connectorFilePaths: listed('connectors'),
  });
  return { descriptor, bundles, root };
}

/** The last step before the upload. */
async function check(descriptor: CloudDescriptor, bundles: readonly CloudTaskBundle[]): Promise<void> {
  const loader = new ChildProcessAgentBundleLoader({ timeoutMs: BUILD_TIMEOUT_MS, nodeExecutablePath: process.execPath, temporaryRootDirectory: os.tmpdir() });
  await new CheckAgentBundles(loader).execute({ agentTasks: agentTasksOf(descriptor), bundles });
}

/** Loads a bundle in a new process outside the project, as the host does, and answers what the script prints last. */
async function runInNewProcess(bundle: CloudTaskBundle, script: string): Promise<unknown> {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-bundle-agent-run-'));
  TEMP_ROOTS.push(directory);
  fs.writeFileSync(path.join(directory, 'bundle.js'), await bundle.bundle.read());
  fs.writeFileSync(path.join(directory, 'run.js'), `const { agentBundle } = require('./bundle.js');\n(async () => { ${script} })();`);
  const output = execFileSync(process.execPath, ['run.js'], { cwd: directory, encoding: 'utf8' });
  return output.trim().split('\n').map((line) => JSON.parse(line) as unknown);
}

afterEach(async () => {
  await Promise.all(BUILDERS.splice(0).map(async (builder) => await builder.discard()));
  TEMP_ROOTS.splice(0).forEach((root) => fs.rmSync(root, { recursive: true, force: true }));
});

describe('BundleBuilder: the bundle of an agent', () => {
  it('exports agentBundle, whose tools a host calls in a process that has only the bundle', async () => {
    const { descriptor, bundles } = await push(PROJECT);
    expect(descriptor.agents).toMatchObject([{
      name: 'support',
      tools: [{ toolName: 'get_order_2', source: { kind: 'own' } }, { toolName: 'support', source: { kind: 'skill', name: 'support' } }],
      permissions: [{ kind: 'store', name: 'orders', capabilities: ['read'] }],
    }]);
    expect(bundles.map(({ name, agentDefinitionHash }) => [name, agentDefinitionHash])).toEqual([['walde-chat-support-chat', expect.stringMatching(/^sha256:[0-9a-f]{64}$/)]]);

    const [shape, read, rejected, answers, ...rest] = await runInNewProcess(bundles[0], `
      const { tools, ...rest } = agentBundle;
      console.log(JSON.stringify({ ...rest, tools }));
      const call = { run: { id: 'run-1', agent: 'support', profile: 'support-chat', callKey: 'k' }, signal: new AbortController().signal };
      const answers = [await tools[0].invoke({ id: 'o-1' }, call), await tools[0].invoke({}, call)];
      console.log(JSON.stringify(answers));
    `) as Record<string, unknown>[];

    expect(shape).toEqual({
      apiVersion: '2026-12-27',
      sdkVersion: expect.any(String),
      taskName: 'walde-chat-support-chat',
      agent: 'support',
      profile: 'support-chat',
      model: 'anthropic/claude-opus-5-5',
      instructions: 'You help customers.',
      step: null,
      skills: [{ name: 'support', description: 'How to help.', files: { 'SKILL.md': 'Read `policy.md` and "${quotes}".\n', 'policy.md': 'Within 30 days.' } }],
      tools: [
        { name: 'get_order_2', description: 'Reads an order.', inputSchema: expect.objectContaining({ type: 'object', required: ['id'] }) },
        { name: 'support', description: 'Asks for support.', inputSchema: expect.objectContaining({ type: 'object' }) },
      ],
    });
    expect(read).toMatchObject({ message: 'order.read', executionId: 'run-1', taskName: 'walde-chat-support-chat', taskKind: 'agent' });
    expect(rejected).toMatchObject({ message: 'tool.input.rejected', executionId: 'run-1' });
    expect(answers).toEqual([
      { kind: 'succeeded', text: '{"id":"o-1","run":"run-1"}' },
      { kind: 'invalid-input', text: 'Error: The input of get_order_2 is not valid: id: Invalid input: expected string, received undefined.' },
    ]);
    expect(rest).toEqual([]);
  }, BUILD_TIMEOUT_MS);

  it('gives an agent a definition that follows the agent and not its profiles, wherever the project is', async () => {
    const first = await push(PROJECT);
    const twoProfiles = await push({
      ...PROJECT,
      'src/agents/support-chat.ts': profileSource('SupportChat', 'openai/other', "{ name: 'Help', description: 'Other.' }"),
      'src/agents/support-night.ts': profileSource('SupportNight', 'openai/other', "{ name: 'Night', description: 'Other.' }"),
    });
    const [definition] = first.bundles.map(({ agentDefinitionHash }) => agentDefinitionHash);
    expect(twoProfiles.bundles.map(({ agentDefinitionHash }) => agentDefinitionHash)).toEqual([definition, definition]);
    expect(twoProfiles.bundles[0].hash).not.toBe(first.bundles[0].hash);
    expect(Buffer.from(await first.bundles[0].bundle.read()).toString('utf8')).not.toContain(first.root);

    const changes = {
      'src/agents/support.ts': PROJECT['src/agents/support.ts'].replace('You help customers.', 'You help people.'),
      'src/skills/support/SKILL.md': PROJECT['src/skills/support/SKILL.md'].replace('Read', 'See'),
    };
    for (const [file, content] of Object.entries(changes)) {
      const { bundles } = await push({ ...PROJECT, [file]: content });
      expect(bundles[0].agentDefinitionHash).not.toBe(definition);
    }
  }, BUILD_TIMEOUT_MS);

  it('stops a push whose agent breaks a rule, naming the file', async () => {
    await expect(push({ ...PROJECT, 'src/agents/support.ts': PROJECT['src/agents/support.ts'].replace("'You help customers.'", "''") }))
      .rejects.toThrow('src/agents/support.ts: "instructions" of agent "support" must have 1 to 100000 characters.');
  }, BUILD_TIMEOUT_MS);

  it('bundles an agent step with its own tools, its parsers and the input side of its result', async () => {
    const { descriptor, bundles, root } = await push(STEP_PROJECT);
    expect(descriptor.agentSteps).toMatchObject([{
      name: 'classify', profile: 'support-chat', agent: 'support',
      permissions: [{ kind: 'store', name: 'customers', capabilities: ['read'] }, { kind: 'store', name: 'orders', capabilities: ['read'] }],
    }]);
    const [chat, step] = bundles;
    expect([chat.name, step.name]).toEqual(['walde-chat-support-chat', 'walde-step-classify']);
    expect(step.stepDefinitionHash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(chat.stepDefinitionHash).toBeUndefined();
    expect(step.agentDefinitionHash).toBe(chat.agentDefinitionHash);
    // The tool of the step is in no other task, neither its code nor its grant.
    expect(Buffer.from(await chat.bundle.read()).toString('utf8')).not.toContain('Finds a customer.');
    expect(Buffer.from(await step.bundle.read()).toString('utf8')).not.toContain(root);

    expect(await runInNewProcess(step, `
      const { step, tools, taskName } = agentBundle;
      const { parseInput, parseOutput } = step;
      console.log(JSON.stringify({ taskName, tools: tools.map(({ name }) => name), step }));
      console.log(JSON.stringify([parseInput({ message: ' hi ' }), parseInput({}), parseOutput({ quantity: 2 })]));
    `)).toEqual([
      {
        taskName: 'walde-step-classify',
        tools: ['get_order_2', 'support', 'find_customer'],
        // The default is not required of the model.
        step: { name: 'classify', goal: 'Classify the request.', outputJsonSchema: expect.objectContaining({ required: ['quantity'] }) },
      },
      [
        { kind: 'valid', value: { message: 'hi' } },
        { kind: 'invalid', text: 'message: Invalid input: expected string, received undefined', paths: ['message'] },
        { kind: 'valid', value: { kind: 'unclear', quantity: 2 } },
      ],
    ]);
  }, BUILD_TIMEOUT_MS);

  it('gives a step a definition that follows its goal, its schemas and its tools, and nothing of the agent', async () => {
    const definitionOf = async (file: string, from: string, to: string): Promise<string | undefined> => {
      const { bundles } = await push({ ...STEP_PROJECT, [file]: STEP_PROJECT[file].replace(from, to) });
      return bundles[1].stepDefinitionHash;
    };
    const step = 'src/steps/classify.ts';
    const definition = await definitionOf(step, '', '');
    expect(await definitionOf('src/agents/support.ts', 'You help customers.', 'You help people.')).toBe(definition);
    expect(await definitionOf('src/agents/support-chat.ts', 'claude-opus-5-5', 'claude-haiku-5-5')).toBe(definition);
    const changed = [
      await definitionOf(step, 'Classify the request.', 'Sort the request.'),
      await definitionOf(step, 'message: z.string()', 'text: z.string()'),
      await definitionOf(step, 'quantity: z.number()', 'quantity: z.string()'),
      await definitionOf('src/tools/find-customer.ts', "'c-1 '", "'c-2 '"),
    ];
    expect(new Set([definition, ...changed]).size).toBe(5);
  }, 7 * BUILD_TIMEOUT_MS); // seven builds, one after the other

  it('leaves the note tool of a step to the host, and follows its recipient in the definition of the step', async () => {
    const pushFor = async (recipient: string) => {
      const step = STEP_PROJECT['src/steps/classify.ts']
        .replace('import { WaldeAgentStep }', 'import { WaldeAgentStep, WaldeInbox, WaldeUser }')
        .replace('[FindCustomer]', `[FindCustomer, WaldeInbox.note({ to: ${recipient} })]`);
      return await push({ ...STEP_PROJECT, 'src/steps/classify.ts': step });
    };
    const { descriptor, bundles } = await pushFor("WaldeUser.fromInput('message')");
    expect(descriptor.agentSteps[0].note).toEqual({ recipient: { kind: 'input', field: 'message' }, source: { kind: 'step', name: 'classify' } });
    expect(descriptor.agents[0].note).toBeNull();
    await check(descriptor, bundles);
    expect(await runInNewProcess(bundles[1], 'console.log(JSON.stringify(agentBundle.tools.map(({ name }) => name)));')).toEqual([['get_order_2', 'support', 'find_customer']]);

    const toRoot = await pushFor('WaldeUser.root()');
    const without = await push(STEP_PROJECT);
    expect(new Set([bundles, toRoot.bundles, without.bundles].map(([, step]) => step.stepDefinitionHash)).size).toBe(3);
    expect(toRoot.bundles[1].agentDefinitionHash).toBe(without.bundles[1].agentDefinitionHash);
  }, BUILD_TIMEOUT_MS);

  it('stops a push whose step has a tool the agent has too', async () => {
    const step = STEP_PROJECT['src/steps/classify.ts'].replace("import { FindCustomer } from '../tools/find-customer'", "import { GetOrder2 as FindCustomer } from '../tools/get-order-2'");
    await expect(push({ ...STEP_PROJECT, 'src/steps/classify.ts': step }))
      .rejects.toThrow('Step "classify" and agent "support" both have a tool named "get_order_2": one from the step, one from the agent\'s own list. Keep one.');
  }, BUILD_TIMEOUT_MS);

  it('holds nothing of a connector that the agent and the step use, and still loads', async () => {
    const { descriptor, bundles } = await push(CONNECTOR_PROJECT);
    await expect(check(descriptor, bundles)).resolves.toBeUndefined();
    expect(agentTasksOf(descriptor).map(({ descriptor: { name, connectors } }) => [name, connectors.map(({ tool }) => tool)])).toEqual([
      ['walde-chat-support-chat', ['listPrices']],
      ['walde-step-classify', ['listPrices', 'refundPayment']],
    ]);
    for (const bundle of bundles) {
      const code = Buffer.from(await bundle.bundle.read()).toString('utf8');
      for (const secret of ['SHOP_PAYMENTS_KEY', 'stripe-client-', 'Refunds a payment.', 'Lists the prices.', 'Look the payment up first.']) {
        expect(code).not.toContain(secret);
      }
      expect(await runInNewProcess(bundle, 'console.log(JSON.stringify(agentBundle.tools.map(({ name }) => name)));')).toEqual([expect.arrayContaining(['get_order_2', 'support'])]);
    }
  }, BUILD_TIMEOUT_MS);

  it('gives the agent and the step another definition with another tool of a connector, and not with other code of the connector', async () => {
    const definitionsOf = async (changes: Readonly<Record<string, string>>) => {
      const [, step] = (await push({ ...CONNECTOR_PROJECT, ...changes })).bundles;
      return { agent: step.agentDefinitionHash, step: step.stepDefinitionHash };
    };
    const agent = 'src/agents/support.ts';
    const step = 'src/steps/classify.ts';
    const first = await definitionsOf({});

    expect(await definitionsOf({ 'src/lib/stripe-client.ts': CONNECTOR_PROJECT['src/lib/stripe-client.ts'].replace('client-', 'other-') })).toEqual(first);
    expect((await definitionsOf({ [step]: CONNECTOR_PROJECT[step].replace(".allow('refundPayment')", ".allow('refundPayment').allow('refundPayment')") })).step).not.toBe(first.step);
    const changedAgent = await definitionsOf({ [agent]: CONNECTOR_PROJECT[agent].replace(".allow('listPrices')", ".allow('listPrices').allow('listPrices')") });
    expect(changedAgent).toEqual({ agent: expect.not.stringMatching(first.agent!), step: first.step });
  }, BUILD_TIMEOUT_MS);

  it('stops a push whose step allows a tool that its agent allows', async () => {
    const step = CONNECTOR_PROJECT['src/steps/classify.ts'].replace("allow('refundPayment')", "allow('listPrices')");
    await expect(push({ ...CONNECTOR_PROJECT, 'src/steps/classify.ts': step })).rejects.toThrow(
      'The cloud code cannot be pushed. The tool stripe.listPrices is allowed by the agent "support" and by the step "classify", which runs it. Keep one of the two.',
    );
  }, BUILD_TIMEOUT_MS);

  it('gives the agent another definition when the own use() of a connector allows another tool', async () => {
    const definitionWith = async (tool: string): Promise<string | undefined> => {
      const connector = CONNECTOR_PROJECT['src/connectors/stripe.ts']
        .replace("static readonly VERSION = 'v1';", `static use(): any { return new ConnectorUse(this as any, undefined).allow('${tool}' as never); }`)
        .replace('WaldeConnector,', 'ConnectorUse, WaldeConnector,');
      const agent = CONNECTOR_PROJECT['src/agents/support.ts'].replace(".allow('listPrices')", '');
      const { bundles } = await push({ ...CONNECTOR_PROJECT, 'src/connectors/stripe.ts': connector, 'src/agents/support.ts': agent, 'src/steps/classify.ts': STEP_PROJECT['src/steps/classify.ts'] });
      return bundles[0].agentDefinitionHash;
    };
    expect(await definitionWith('listPrices')).not.toBe(await definitionWith('refundPayment'));
  }, BUILD_TIMEOUT_MS);

  describe('an agent that needs more of a connector than its class stops the push', () => {
    const CONNECTOR = `${CONNECTOR_PROJECT['src/connectors/stripe.ts'].replace("static readonly VERSION = 'v1';", "static readonly VERSION = 'v1';\n  static label(): string { return 'Stripe'; }")}\nexport const CURRENCY = 'EUR';\nexport interface StripeOptions { readonly mode: string }`;
    const AGENT = CONNECTOR_PROJECT['src/agents/support.ts'];
    const projectWith = (changes: Readonly<Record<string, string>>) => ({ ...CONNECTOR_PROJECT, 'src/connectors/stripe.ts': CONNECTOR, ...changes });
    const agentWith = (imports: string, instructions: string): string => `${imports}\n${AGENT.replace("'You help customers.'", instructions)}`;
    const uses = (name: string): string => `The cloud code cannot be pushed. The code of the agent "support" uses "${name}" of connectors/stripe.ts. An agent can use only the class of a connector. Move "${name}" to a file under lib/, and import the class by its name: import { Stripe }. An "export * as", a destructured "import *", a require() and an import() use the whole file.`;
    const reads = (name: string): string => `The code of an agent reads "${name}" of the class Stripe of connectors/stripe.ts. An agent has only its use(). Move the value to a file under lib/.`;

    it.each<[string, Readonly<Record<string, string>>]>([
      ['a named import', { 'src/agents/support.ts': agentWith("import { CURRENCY } from '../connectors/stripe';", 'CURRENCY') }],
      ['a namespace', { 'src/agents/support.ts': agentWith("import * as s from '../connectors/stripe';", '`Use ${s.CURRENCY}.`') }],
      ['a namespace read by a computed name', { 'src/agents/support.ts': agentWith("import * as s from '../connectors/stripe';\nconst name: string = 'CURRENCY';", '`Use ${(s as any)[name]}.`') }],
      ['require()', { 'src/agents/support.ts': agentWith('', "`Use ${require('../connectors/stripe').CURRENCY}.`") }],
      ['a file that exports it again', { 'src/lib/shared.ts': "export { CURRENCY } from '../connectors/stripe';", 'src/agents/support.ts': agentWith("import { CURRENCY } from '../lib/shared';", 'CURRENCY') }],
      ['a file that exports everything again', { 'src/lib/shared.ts': "export * from '../connectors/stripe';", 'src/agents/support.ts': agentWith("import { CURRENCY } from '../lib/shared';", 'CURRENCY') }],
      ['the handler of a tool', { 'src/tools/get-order-2.ts': `import * as s from '../connectors/stripe';\n${CONNECTOR_PROJECT['src/tools/get-order-2.ts'].replace('id: input.id', 'id: s.CURRENCY')}` }],
      ['an import() in a handler', { 'src/tools/get-order-2.ts': CONNECTOR_PROJECT['src/tools/get-order-2.ts'].replace('id: input.id', "id: (await import('../connectors/stripe')).CURRENCY") }],
    ])('through %s, at the build', async (_name, changes) => {
      await expect(push(projectWith(changes))).rejects.toThrow(uses('CURRENCY'));
    }, BUILD_TIMEOUT_MS);

    it.each([
      ['a static member', 'Stripe.VERSION', 'VERSION'],
      ['a static helper', 'Stripe.label()', 'label'],
      ['the tools of an instance', '`Use ${Object.keys(new Stripe().tools)}.`', 'tools'],
      ['the environment of an instance', '`Use ${Object.keys(new Stripe().environment)}.`', 'environment'],
    ])('through %s, when its bundle loads', async (_name, instructions, member) => {
      const { descriptor, bundles } = await push(projectWith({ 'src/agents/support.ts': agentWith('', instructions) }));
      const checked = check(descriptor, bundles);
      await expect(checked).rejects.toThrow('The cloud code cannot be pushed. The agent "support" needs more of a connector than its class. ');
      await expect(checked).rejects.toThrow(reads(member));
    }, BUILD_TIMEOUT_MS);

    it('through a member whose error its own code catches', async () => {
      const instructions = "(() => { try { return Stripe.VERSION; } catch { return 'none'; } })()";
      const { descriptor, bundles } = await push(projectWith({ 'src/agents/support.ts': agentWith('', instructions) }));
      await expect(check(descriptor, bundles)).rejects.toThrow(`The cloud code cannot be pushed. The agent "support" needs more of a connector than its class. ${reads('VERSION')}`);
    }, BUILD_TIMEOUT_MS);

    it('and one that imports the class and a type of the file does not', async () => {
      const { descriptor, bundles } = await push(projectWith({ 'src/agents/support.ts': agentWith("import { StripeOptions } from '../connectors/stripe';\nconst options: StripeOptions = { mode: 'live' };", '`Use ${options.mode}.`') }));
      await expect(check(descriptor, bundles)).resolves.toBeUndefined();
    }, BUILD_TIMEOUT_MS);
  });

  describe('the check of the bundles', () => {
    it('gives the code of an agent nothing of the environment of the push', async () => {
      process.env.WALDE_SPEC_CREDENTIAL = 'a-credential';
      try {
        const agent = PROJECT['src/agents/support.ts'].replace("'You help customers.'", "((): string => { if (process.env.WALDE_SPEC_CREDENTIAL === undefined) { throw new Error('nothing to see'); } return 'x'; })()");
        const { descriptor, bundles } = await push({ ...PROJECT, 'src/agents/support.ts': agent });
        await expect(check(descriptor, bundles)).rejects.toThrow('nothing to see');
      } finally {
        delete process.env.WALDE_SPEC_CREDENTIAL;
      }
    }, BUILD_TIMEOUT_MS);

    it('gives it the variables of its container', async () => {
      const loader = new ChildProcessAgentBundleLoader({ timeoutMs: 5_000, nodeExecutablePath: process.execPath, temporaryRootDirectory: os.tmpdir() });
      const load = await loader.load(Buffer.from('throw new Error(JSON.stringify(process.env));'));
      const { __CF_USER_TEXT_ENCODING: _ofMacOs, ...seen } = JSON.parse(load.kind === 'failed' ? load.reason : '{}') as Record<string, string>;
      expect(seen).toEqual(AGENT_CONTAINER_ENVIRONMENT);
    });

    it('takes instructions that follow the clock and the environment', async () => {
      const instructions = "`Now ${process.hrtime.bigint()} in ${process.env.HOME} with ${process.env.PATH!.split(':').length}`";
      const { descriptor, bundles } = await push({ ...CONNECTOR_PROJECT, 'src/agents/support.ts': CONNECTOR_PROJECT['src/agents/support.ts'].replace("'You help customers.'", instructions) });
      await expect(check(descriptor, bundles)).resolves.toBeUndefined();
    }, BUILD_TIMEOUT_MS);

    it('answers in time when a program that the bundle started goes on, and from another directory', async () => {
      const loader = new ChildProcessAgentBundleLoader({ timeoutMs: 1_500, nodeExecutablePath: process.execPath, temporaryRootDirectory: os.tmpdir() });
      const code = "require('child_process').spawn(process.execPath, ['-e', 'setTimeout(() => {}, 6000)'], { stdio: ['ignore', 'ignore', 'inherit'] }); process.chdir('/');";
      const startedAt = Date.now();
      await expect(loader.load(Buffer.from(`${code} module.exports.agentBundle = {};`))).resolves.toEqual({ kind: 'loaded' });
      await expect(loader.load(Buffer.from(`${code} while (true) {}`))).resolves.toEqual({ kind: 'failed', reason: 'It did not load within 1.5 seconds.' });
      expect(Date.now() - startedAt).toBeLessThan(5_000);
    });

    it.each([
      ['hangs', 'while (true) {}', 'It did not load within 1 seconds.'],
      ['ends its process', 'process.exit(3);', 'Its process exited with status 3 while it loaded.'],
    ])('refuses a bundle that %s', async (_name, code, reason) => {
      const loader = new ChildProcessAgentBundleLoader({ timeoutMs: 1_000, nodeExecutablePath: process.execPath, temporaryRootDirectory: os.tmpdir() });
      await expect(loader.load(Buffer.from(code))).resolves.toEqual({ kind: 'failed', reason });
    });
  });
});
