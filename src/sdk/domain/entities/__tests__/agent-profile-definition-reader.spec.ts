import { describe, expect, it } from 'vitest';

import { AgentProfileDefinitionReader, assertDistinctChatHandles, assertOneAgentForEachPool } from '../agent-profile-definition-reader';
import { WaldeRuntime } from '../task-runtime-declaration';
import { WaldeUserPool } from '../user-pool';
import { Support, agentClassWith, profileClassWith } from './agent-fixtures';

const FILE = '/home/anna/shop/dev/cloud/src/agents/support-chat.ts';
const SOURCE = 'dev/cloud/src/agents/support-chat.ts';
const projectAgents = [{ name: 'support', agentClass: Support }];

class MembersUserPool extends WaldeUserPool {}
class TrialGuestsUserPool extends WaldeUserPool {}
class Members extends WaldeUserPool {}

const chatWith = (members: object): object => ({ chat: { name: 'Club desk', description: 'd', ...members } });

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

  it('answers the pools whose users reach the chat by name, sorted, with the name of the business', () => {
    expect(read(chatWith({ userPools: [TrialGuestsUserPool, MembersUserPool], businessName: 'Riverside Tennis' }))).toMatchObject({
      chat: { name: 'Club desk', handle: 'club-desk', userPools: ['members', 'trial-guests'], businessName: 'Riverside Tennis' },
    });
  });

  it('gives a chat without a pool neither member', () => {
    const { chat } = read(chatWith({ userPools: undefined, businessName: undefined })) as { readonly chat: object };
    expect(chat).toStrictEqual({ name: 'Club desk', description: 'd', handle: 'club-desk' });
  });

  it.each([
    [{}],
    [{ speaker: 'masculine' }],
    [{ instructions: 'x'.repeat(4_000) }],
    [{ speaker: 'feminine', instructions: 'Read order numbers digit by digit.' }],
  ])('reads a voice as it is declared, without the defaults: %#', (voice) => {
    expect(read({ voice })).toMatchObject({ voice });
    expect((read({ voice: { speaker: undefined, instructions: undefined, ...voice } }) as { voice: object }).voice).toStrictEqual(voice);
  });

  it('gives a profile without a voice no such member', () => {
    expect(read({})).not.toHaveProperty('voice');
    expect(read({ voice: undefined })).not.toHaveProperty('voice');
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
    ['one pool that is no list', chatWith({ userPools: MembersUserPool, businessName: 'b' }), '"userPools" of the chat of profile "support-chat" must be a list with at least one class that extends WaldeUserPool, or absent.'],
    ['an empty list of pools', chatWith({ userPools: [], businessName: 'b' }), '"userPools" of the chat of profile "support-chat" must be a list with at least one class that extends WaldeUserPool, or absent.'],
    ['the name of a pool in place of its class', chatWith({ userPools: ['members'], businessName: 'b' }), '"userPools" of the chat of profile "support-chat" must be a list with at least one class that extends WaldeUserPool, or absent.'],
    ['a pool class whose name gives no name of a pool', chatWith({ userPools: [Members], businessName: 'b' }), '"userPools" of the chat of profile "support-chat" must be a list with at least one class that extends WaldeUserPool, or absent.'],
    ['one pool twice', chatWith({ userPools: [MembersUserPool, MembersUserPool], businessName: 'b' }), '"userPools" of the chat of profile "support-chat" names the user pool "members" twice.'],
    ['pools without the name of the business', chatWith({ userPools: [MembersUserPool] }), 'the chat of profile "support-chat" names user pools, so it needs a "businessName" of 1 to 60 characters. Walde tells the users under this name who can read what they write.'],
    ['a long name of the business', chatWith({ userPools: [MembersUserPool], businessName: 'x'.repeat(61) }), 'the chat of profile "support-chat" names user pools, so it needs a "businessName" of 1 to 60 characters. Walde tells the users under this name who can read what they write.'],
    ['the name of the business without pools', chatWith({ businessName: 'b' }), 'the chat of profile "support-chat" has a "businessName" and no "userPools", so nobody would read it. Name the pools, or remove it.'],
    ['a voice that is no object', { voice: 'feminine' }, '"voice" of profile "support-chat" must be an object with "speaker" and "instructions", both optional.'],
    ['a voice that is null', { voice: null }, '"voice" of profile "support-chat" must be an object with "speaker" and "instructions", both optional.'],
    ['another member of a voice', { voice: { speaker: 'feminine', speed: 2 } }, '"voice" of profile "support-chat" has the member "speed". Only "speaker" and "instructions" are known.'],
    ['another speaker', { voice: { speaker: 'robot' } }, '"voice" of profile "support-chat" needs the "speaker" "feminine" or "masculine", or none.'],
    ['long instructions of a voice', { voice: { instructions: 'x'.repeat(4_001) } }, '"voice" of profile "support-chat" needs "instructions" of at most 4000 characters, or none.'],
    ['instructions of a voice that are no text', { voice: { instructions: ['Slowly.'] } }, '"voice" of profile "support-chat" needs "instructions" of at most 4000 characters, or none.'],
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

describe('assertOneAgentForEachPool', () => {
  it('refuses two profiles that answer the users of one pool, and nothing else', () => {
    const profile = (name: string, userPools?: readonly string[]) => ({ name, chat: { name, description: 'd', handle: name, ...(userPools === undefined ? {} : { userPools }) } });
    expect(() => assertOneAgentForEachPool([{ name: 'bulk', chat: null }, profile('desk', ['members']), profile('stock'), profile('trial', ['trial-guests'])])).not.toThrow();
    expect(() => assertOneAgentForEachPool([profile('night-desk', ['members', 'trial-guests']), profile('desk', ['members'])]))
      .toThrow(new Error('Profiles "desk" and "night-desk" both answer the users of the user pool "members". One agent answers a pool: remove it from the "userPools" of the other.'));
  });
});
