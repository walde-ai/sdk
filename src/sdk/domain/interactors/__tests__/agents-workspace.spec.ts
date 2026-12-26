import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';

const SDK_PACKAGE_ROOT = path.resolve(__dirname, '../../../../..');
const MODEL = 'anthropic/claude-opus-5-5';
const CHAT = { name: 'Order support', description: "Answers questions about \"orders\" and what's left." };
const CHECK_TIMEOUT_MS = 60_000;

/** The scaffolds of an agent and of a profile, and the check of what they wrote with the push's own rules. */
describe('MakeWaldeWorkspace() agents', () => {
  let root: string;
  const agent = (name: string) => MakeWaldeWorkspace().agent({ name, path: root }).scaffold().resolve();
  const profile = (overrides: Partial<Parameters<ReturnType<typeof MakeWaldeWorkspace>['agentProfile']>[0]> = {}) =>
    MakeWaldeWorkspace().agentProfile({ name: 'SupportChat', agent: 'Support', model: MODEL, path: root, ...overrides }).scaffold().resolve();
  const check = () => MakeWaldeWorkspace().agents({ path: root }).check().resolve();
  const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');
  const write = (file: string, text: string): void => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), text);
  };

  beforeEach(() => {
    root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'walde-agents-workspace-')));
    write('dev/cloud/package.json', JSON.stringify({ name: 'cloud', private: true }));
    fs.mkdirSync(path.join(root, 'dev/cloud/node_modules/@walde.ai'), { recursive: true });
    fs.symlinkSync(SDK_PACKAGE_ROOT, path.join(root, 'dev/cloud/node_modules/@walde.ai/sdk'), 'dir');
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes an agent and a profile that the check accepts', async () => {
    expect((await agent('Support')).unwrap()).toEqual({ fileName: 'dev/cloud/src/agents/support.ts', className: 'Support' });
    const chat = { ...CHAT, handle: 'order-support' };
    expect((await profile({ chat: CHAT, size: 'm1.large' })).unwrap()).toEqual({ fileName: 'dev/cloud/src/agents/support-chat.ts', className: 'SupportChat', chat });
    expect((await profile({ name: 'SupportSteps' })).unwrap().chat).toBeNull();

    const { agents, profiles } = (await check()).unwrap();
    expect(agents).toMatchObject([{ name: 'support', className: 'Support', tools: [], skills: [], permissions: [] }]);
    expect(profiles).toMatchObject([
      { name: 'support-chat', agent: 'support', model: MODEL, runtime: { kind: 'job', size: 'm1.large' }, chat },
      { name: 'support-steps', runtime: { size: 'c1.medium' }, chat: null },
    ]);
  }, CHECK_TIMEOUT_MS);

  it('answers the agent steps with what their agent has for them, and their broken rules', async () => {
    await agent('Support');
    await profile({ name: 'SupportSteps' });
    fs.symlinkSync(path.join(SDK_PACKAGE_ROOT, 'node_modules/zod'), path.join(root, 'dev/cloud/node_modules/zod'), 'dir');
    const step = (goal: string): string => [
      "import { WaldeAgentStep } from '@walde.ai/sdk';",
      "import { z } from 'zod';",
      "import { SupportSteps } from '../agents/support-steps';",
      'export class Classify extends WaldeAgentStep<unknown, unknown> {',
      '  readonly inputSchema = z.object({ message: z.string().transform((text) => (text === "long" ? "x".repeat(200_000) : text)) });',
      '  readonly outputSchema = z.object({ kind: z.string() });',
      '  readonly agent = SupportSteps;',
      `  readonly goal = '${goal}';`,
      '}',
    ].join('\n');
    write('dev/cloud/src/steps/classify.ts', step('Classify it.'));
    expect((await check()).unwrap().steps).toMatchObject([{ name: 'classify', agent: 'support', profile: 'support-steps', goal: 'Classify it.', tools: [] }]);
    const inputCheckOf = async (input: unknown) => {
      const { steps } = (await MakeWaldeWorkspace().agents({ path: root }).check({ stepInput: { step: 'classify', input } }).resolve()).unwrap();
      return steps[0].inputCheck;
    };
    expect(await inputCheckOf({ message: 'Two "blue" coats', later: 1 }))
      .toEqual({ kind: 'valid', firstMessage: 'Goal:\nClassify it.\n\nInput:\n{"message":"Two \\"blue\\" coats"}' });
    expect(await inputCheckOf({})).toEqual({ kind: 'invalid', text: 'message (Invalid input: expected string, received undefined)' });
    expect(await inputCheckOf({ message: 'long' })).toEqual({ kind: 'invalid', text: 'it has 200014 characters as JSON once the schema has read it; the limit is 200000.' });
    write('dev/cloud/src/steps/classify.ts', step(''));
    expect((await check()).unwrapErr().message).toBe('dev/cloud/src/steps/classify.ts: "goal" of step "classify" must have 1 to 20000 characters.');
  }, CHECK_TIMEOUT_MS);

  it('answers nothing for a project without agents, without running its code', async () => {
    write('dev/cloud/src/tools/broken.ts', 'throw new Error("never read");');
    expect((await check()).unwrap()).toEqual({ agents: [], profiles: [], steps: [] });
  });

  it('answers the first broken rule in its own words', async () => {
    await agent('Support');
    write('dev/cloud/src/agents/support.ts', read('dev/cloud/src/agents/support.ts').replace("'You are Support.'", "''"));
    expect((await check()).unwrapErr().message).toBe('dev/cloud/src/agents/support.ts: "instructions" of agent "support" must have 1 to 100000 characters.');
  }, CHECK_TIMEOUT_MS);

  it.each(['tools', 'skills', 'agents', 'steps'])('names the file of dev/cloud/src/%s that does not load', async (directory) => {
    await agent('Support');
    write(`dev/cloud/src/${directory}/broken.ts`, 'throw new Error("no key");');
    if (directory === 'skills') {
      write('dev/cloud/src/skills/broken/SKILL.md', '---\nname: broken\ndescription: Broken.\n---\n\nBroken.\n');
    }
    expect((await check()).unwrapErr().message).toBe(`dev/cloud/src/${directory}/broken.ts: The file cannot be loaded: no key`);
  }, CHECK_TIMEOUT_MS);

  it('changes nothing when a file exists', async () => {
    await agent('Support');
    write('dev/cloud/src/agents/support-chat.ts', 'mine');
    expect((await agent('Support')).unwrapErr()).toBe('dev/cloud/src/agents/support.ts already exists.');
    expect((await profile()).unwrapErr()).toBe('dev/cloud/src/agents/support-chat.ts already exists.');
    expect(read('dev/cloud/src/agents/support-chat.ts')).toBe('mine');
  });

  it.each([
    ['an agent without a file', {}, 'dev/cloud/src/agents/support.ts does not exist. Run `walde agent create --name Support` first.'],
    ['a name that is not a class name', { name: 'support-chat' }, "requires --name to be the profile's PascalCase class name"],
    ['a name over 49 characters', { name: `S${'a'.repeat(49)}` }, 'at most 49 characters'],
    ['an agent that is not a class name', { agent: 'support' }, "requires --agent to be the agent's PascalCase class name"],
    ['an empty model', { model: ' ' }, 'requires --model to name a model'],
    ['an unknown size', { size: 'c1.small' }, 'has no size "c1.small". The sizes are: c1.medium, '],
    ['the name of Walde', { chat: { ...CHAT, name: 'Walde' } }, "is reserved to Walde's own agent."],
    ['a description over 200 characters', { chat: { ...CHAT, description: 'a'.repeat(201) } }, 'must have 1 to 200 characters.'],
  ])('refuses %s and writes nothing', async (_label, overrides, fragment) => {
    expect((await profile(overrides)).unwrapErr()).toContain(fragment);
    expect(fs.existsSync(path.join(root, 'dev/cloud/src/agents'))).toBe(false);
  });

  it('refuses an agent name that is not a class name', async () => {
    expect((await agent('support')).unwrapErr()).toContain("requires --name to be the agent's PascalCase class name");
  });
});
