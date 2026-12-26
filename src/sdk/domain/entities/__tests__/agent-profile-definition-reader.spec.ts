import { describe, expect, it } from 'vitest';

import { AgentProfileDefinitionReader, assertDistinctChatHandles } from '../agent-profile-definition-reader';
import { WaldeRuntime } from '../task-runtime-declaration';
import { Support, agentClassWith, profileClassWith } from './agent-fixtures';

const FILE = '/home/anna/shop/dev/cloud/src/agents/support-chat.ts';
const SOURCE = 'dev/cloud/src/agents/support-chat.ts';
const projectAgents = [{ name: 'support', agentClass: Support }];

const read = (members: object): unknown =>
  new AgentProfileDefinitionReader().fromModule({ SupportChat: profileClassWith(members) }, { filePath: FILE, projectAgents });

describe('AgentProfileDefinitionReader', () => {
  it('answers the profile as data, with the runtime complete and the handle of its chat', () => {
    expect(read({ chat: { name: 'Order support', description: 'Answers questions.' } })).toEqual({
      name: 'support-chat',
      profileClass: expect.any(Function),
      agent: 'support',
      model: 'anthropic/claude-opus-5-5',
      runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 },
      chat: { name: 'Order support', description: 'Answers questions.', handle: 'order-support' },
    });
  });

  it('reads a profile without a chat', () => {
    expect(read({})).toMatchObject({ chat: null });
  });

  it.each([
    ['a name of 50 characters', `${'a'.repeat(50)}.ts`],
    ['a name of 70 characters', `${'a'.repeat(70)}.ts`],
    ['a name with a capital letter', 'supportChat.ts'],
  ])('refuses %s', (_case, fileName) => {
    expect(() => new AgentProfileDefinitionReader().fromModule({ SupportChat: profileClassWith({}) }, { filePath: `/shop/dev/cloud/src/agents/${fileName}`, projectAgents }))
      .toThrow(new Error(`dev/cloud/src/agents/${fileName}: a profile name has 1 to 49 lowercase letters, digits or inner dashes.`));
  });

  it.each([
    ['an agent that is no class', { agent: 'support' }, '"agent" of profile "support-chat" must be a class that extends WaldeAgent.'],
    ['an agent of no file', { agent: agentClassWith({}, 'Other') }, '"agent" of profile "support-chat" is the class "Other", which no file of dev/cloud/src/agents exports.'],
    ['a model of 101 characters', { model: 'm'.repeat(101) }, '"model" of profile "support-chat" must have at most 100 characters.'],
    ['no model', { model: ' ' }, '"model" of profile "support-chat" must name a model, such as "anthropic/claude-opus-5-5".'],
    ['no runtime', { runtime: undefined }, 'profile "support-chat" needs a "runtime". An agent runs in a container: use WaldeRuntime.job().'],
    ['a dedicated Lambda', { runtime: WaldeRuntime.dedicated() }, 'profile "support-chat" runs on dedicated. An agent runs in a container: use WaldeRuntime.job().'],
    ['a pooled Lambda', { runtime: WaldeRuntime.pooled('shared') }, 'profile "support-chat" runs on pooled. An agent runs in a container: use WaldeRuntime.job().'],
    ['a container pool', { runtime: { ...WaldeRuntime.pooled('shared'), kind: 'container-pool' } }, 'profile "support-chat" runs on container pool "shared". An agent runs in a container: use WaldeRuntime.job().'],
    ['an unknown size', { runtime: WaldeRuntime.job({ size: 'big' as never }) }, 'profile "support-chat" declares a job with size "big"; use c1, m1 or r1 with medium, large, xlarge, 2xlarge or 4xlarge, such as \'m1.large\'.'],
    ['a chat that is no object', { chat: true }, 'the chat name of profile "support-chat" must have 1 to 40 characters.'],
    ['a long chat name', { chat: { name: 'x'.repeat(41), description: 'd' } }, 'the chat name of profile "support-chat" must have 1 to 40 characters.'],
    ['a long description', { chat: { name: 'Support', description: 'x'.repeat(201) } }, 'the chat description of profile "support-chat" must have 1 to 200 characters.'],
    ['a chat name without a handle', { chat: { name: '***', description: 'd' } }, 'the chat name "***" of profile "support-chat" needs at least one letter from a to z or one digit.'],
    ['the reserved handle', { chat: { name: 'Walde', description: 'd' } }, 'the chat name "Walde" of profile "support-chat" is reserved to Walde\'s own agent.'],
  ])('refuses %s', (_case, members, message) => {
    expect(() => read(members)).toThrow(new Error(`${SOURCE}: ${message}`));
  });
});

describe('assertDistinctChatHandles', () => {
  it('refuses two chats with one handle and ignores profiles without a chat', () => {
    const chat = (name: string) => ({ name, description: 'd', handle: 'support' });
    expect(() => assertDistinctChatHandles([{ name: 'bulk', chat: null }, { name: 'support-chat', chat: chat('Support') }])).not.toThrow();
    expect(() => assertDistinctChatHandles([{ name: 'support-night', chat: chat('Süpport') }, { name: 'support-chat', chat: chat('Support') }]))
      .toThrow(new Error('Profiles "support-chat" and "support-night" have chat names that people would write the same way on WhatsApp: "@support". Change one.'));
  });
});
