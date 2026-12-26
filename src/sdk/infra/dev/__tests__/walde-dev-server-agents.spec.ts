import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

/** Agents under `walde dev`: one line each, behind the skills they list, and a broken one stops the start. */
describe('WaldeDevServer: the local agents', () => {
  let root: string;
  let server: WaldeDevServer;
  let port: number;
  const lines: string[] = [];

  const write = (relativePath: string, text: string): void => {
    const filePath = path.join(root, 'dev/cloud/src', relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
  };
  const profile = (className: string, members: string): string => `
import { WaldeAgentProfile, WaldeRuntime } from '${SDK_ENTRY}';
import { Support } from './support';
export class ${className} extends WaldeAgentProfile {
  readonly agent = Support;
  readonly model = 'anthropic/claude-opus-5-5';
  ${members}
}`;

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-agents-'));
    const cloud = path.join(root, 'dev/cloud');
    write('skills/refunds.ts', `import { WaldeSkill } from '${SDK_ENTRY}';\nexport class Refunds extends WaldeSkill {}`);
    write('skills/refunds/SKILL.md', '---\nname: refunds\ndescription: How to refund an order.\n---\n\nRefund it.\n');
    write('agents/support.ts', `
import { WaldeAgent } from '${SDK_ENTRY}';
import { Refunds } from '../skills/refunds';
export class Support extends WaldeAgent {
  readonly instructions = 'You help.';
  readonly skills = [Refunds];
}`);
    port = await freePort();
    server = new WaldeDevServer({
      tasksDirectories: [path.join(cloud, 'src/tasks')],
      storesDirectory: path.join(cloud, 'src/stores'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
      port,
      localEngineFile: path.resolve(__dirname, '../../../../../../local-engine/dist/local-engine.cjs'),
    });
  });

  afterEach(async () => {
    await server.stop();
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it('prints one line for each agent and each profile', async () => {
    write('agents/support-chat.ts', profile('SupportChat', "readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });\n  readonly chat = { name: 'Order support', description: 'Helps.' };"));
    write('agents/support-steps.ts', profile('SupportSteps', "readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });"));
    await server.start();
    const printed = lines.filter((line) => /^Local (skill|agent)/.test(line));
    expect(printed).toHaveLength(4);
    expect(printed[0]).toMatch(/^Local skill: refunds/);
    expect(printed[1]).toMatch(/^Local agent: support {2}0 tools, 1 skill {2}.*dev\/cloud\/src\/agents\/support\.ts$/);
    expect(printed[2]).toMatch(/^Local agent profile: support-chat {2}agent support, @order-support {2}.*support-chat\.ts$/);
    expect(printed[3]).toMatch(/^Local agent profile: support-steps {2}agent support, no chat {2}/);
  });

  const step = (goal: string): string => `
import { z } from 'zod';
import { WaldeAgentStep } from '${SDK_ENTRY}';
import { SupportSteps } from '../agents/support-steps';
export class Classify extends WaldeAgentStep<{ message: string }, { kind: string }> {
  readonly inputSchema = z.object({ message: z.string() });
  readonly outputSchema = z.object({ kind: z.string() });
  readonly agent = SupportSteps;
  readonly goal = '${goal}';
}`;

  it('prints a line for each agent step, which a workflow can place', async () => {
    write('agents/support-steps.ts', profile('SupportSteps', "readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });"));
    write('steps/classify.ts', step('Classify it.'));
    write('workflows/handle-request.ts', `
import { z } from 'zod';
import { WaldeStep, WaldeTransition, WaldeWorkflow } from '${SDK_ENTRY}';
import { Classify } from '../steps/classify';
export class HandleRequestWorkflow extends WaldeWorkflow<{ message: string; kind?: string }> {
  static readonly stateSchema = z.object({ message: z.string(), kind: z.string().optional() });
  readonly steps = { classify: WaldeStep.of(Classify) };
  transitions(steps: typeof this.steps) {
    return [WaldeTransition.start(steps.classify), WaldeTransition.from(steps.classify).toEnd()];
  }
}`);
    await server.start();
    expect(lines).toContainEqual(expect.stringMatching(/^Local agent step: classify {2}profile support-steps, 0 tools {2}.*dev\/cloud\/src\/steps\/classify\.ts$/));
    expect(lines).toContain('Local workflow: handle-request version 1 (1 step)');
  });

  it('does not start with a broken agent step', async () => {
    write('agents/support-steps.ts', profile('SupportSteps', "readonly runtime = WaldeRuntime.job({ size: 'c1.medium' });"));
    write('steps/classify.ts', step(''));
    await expect(server.start()).rejects.toThrow('dev/cloud/src/steps/classify.ts: "goal" of step "classify" must have 1 to 20000 characters.');
  });

  it('checks the uses of connectors of an agent as the push does', async () => {
    write('connectors/stripe/SKILL.md', '---\nname: stripe\ndescription: Payments.\n---\n\nLook it up.\n');
    write('connectors/stripe.ts', `
import { z } from 'zod';
import { WaldeConnector } from '${SDK_ENTRY}';
export class Stripe extends WaldeConnector {
  readonly tools = { listPrices: this.tool({ description: 'Lists.', inputSchema: z.object({}), outputSchema: z.object({}), handler: async () => ({}) }) };
}`);
    const agent = (name: string, use: string): string => `
import { WaldeAgent } from '${SDK_ENTRY}';
import { Stripe } from '../connectors/stripe';
export class ${name} extends WaldeAgent {
  readonly instructions = 'You help.';
  readonly connectors = [${use}];
}`;
    write('agents/support.ts', agent('Support', "Stripe.use().allow('listPrices')"));
    write('agents/sales.ts', agent('Sales', 'Stripe.use()'));
    await expect(server.start()).rejects.toThrow('The agent "sales" uses the connector "stripe" and allows none of its tools. Add .allow(\'<tool>\').');
  });

  it.each(['tools', 'agents', 'steps'])('names the file of %s that does not load, and does not start', async (directory) => {
    write(`${directory}/broken.ts`, 'throw new Error("no key");');
    await expect(server.start()).rejects.toThrow(`dev/cloud/src/${directory}/broken.ts: The file cannot be loaded: no key`);
  });

  it('does not start with a broken rule', async () => {
    write('agents/support-chat.ts', profile('SupportChat', "readonly runtime = WaldeRuntime.dedicated();"));
    await expect(server.start()).rejects.toThrow('dev/cloud/src/agents/support-chat.ts: profile "support-chat" runs on dedicated. An agent runs in a container: use WaldeRuntime.job().');
    await expect(fetch(`http://127.0.0.1:${port}/`)).rejects.toThrow();
  });
});
