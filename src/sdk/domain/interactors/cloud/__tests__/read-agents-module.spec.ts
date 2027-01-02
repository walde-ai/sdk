import { describe, expect, it } from 'vitest';

import { GetOrder, ReadSheet, PROJECT_SKILLS, PROJECT_TOOLS, RecordRefund, Support, agentClassWith, profileClassWith } from '@/sdk/domain/entities/__tests__/agent-fixtures';
import { Billing, PROJECT_CONNECTORS, Stripe, labelsOf } from '@/sdk/domain/entities/__tests__/connector-fixtures';

import { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import { WaldeFileView } from '@/sdk/domain/entities/file-view';
import { WaldeInbox } from '@/sdk/domain/entities/inbox';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { WaldeParam } from '@/sdk/domain/entities/param-limit';

import { readAgentsModule } from '../read-agents-module';

class MembersUserPool extends WaldeUserPool {}

const AGENTS = '/shop/dev/cloud/src/agents';

function read(files: Record<string, object>, { pushesNotes, pushesModelNeeds, pushesVoices }: { readonly pushesNotes?: boolean; readonly pushesModelNeeds?: boolean; readonly pushesVoices?: boolean } = { pushesNotes: true, pushesModelNeeds: true, pushesVoices: true }): { answer: ReturnType<typeof readAgentsModule>; failures: string[] } {
  const failures: string[] = [];
  const answer = readAgentsModule({
    files: Object.entries(files).map(([name, moduleNamespace]) => ({ moduleNamespace, filePath: `${AGENTS}/${name}.ts` })),
    projectTools: PROJECT_TOOLS,
    projectSkills: PROJECT_SKILLS,
    projectConnectors: PROJECT_CONNECTORS,
    pushesNotes,
    pushesModelNeeds,
    pushesVoices,
    report: (_filePath, error) => failures.push((error as Error).message),
  });
  return { answer, failures };
}

const chat = { name: 'Support', description: 'Answers questions.' };

describe('readAgentsModule', () => {
  it('answers agents and profiles as plain data, whatever the order of the files', () => {
    const { answer, failures } = read({ 'a-support': { ASupport: profileClassWith({ chat }, 'ASupport') }, support: { Support } });
    expect(failures).toEqual([]);
    expect(JSON.parse(JSON.stringify(answer))).toEqual({
      agents: [{
        name: 'support',
        instructions: 'You answer questions about orders.',
        tools: [{ toolName: 'get_order', source: { kind: 'own' } }, { toolName: 'record_refund', source: { kind: 'skill', name: 'refunds' } }],
        note: null,
        skills: ['refunds'],
        permissions: [{ kind: 'store', name: 'orders', capabilities: ['read', 'write'] }],
        connectors: [],
        filePath: `${AGENTS}/support.ts`,
        className: 'Support',
      }],
      profiles: [{
        name: 'a-support',
        agent: 'support',
        model: 'anthropic/claude-opus-5-5',
        runtime: { kind: 'job', size: 'c1.medium', timeoutSeconds: 3600, diskGb: 20 },
        chat: { ...chat, handle: 'support' },
        filePath: `${AGENTS}/a-support.ts`,
        className: 'ASupport',
      }],
    });
  });

  it('answers the voice that a profile declares', () => {
    const { answer, failures } = read({ support: { Support }, 'support-chat': { SupportChat: profileClassWith({ chat, voice: { speaker: 'masculine' } }) } });
    expect(failures).toEqual([]);
    expect(answer.profiles).toMatchObject([{ name: 'support-chat', voice: { speaker: 'masculine' } }]);
  });

  it('refuses a voice for a CLI that would push the profile without it', () => {
    const files = { support: { Support }, 'support-chat': { SupportChat: profileClassWith({ chat, voice: {} }) } };
    expect(read(files, { pushesNotes: true, pushesModelNeeds: true }).failures)
      .toEqual(['The profile "support-chat" declares a voice, which this version of the Walde CLI does not know. Update the CLI.']);
    expect(read({ support: { Support }, 'support-chat': { SupportChat: profileClassWith({ chat }) } }, {}).failures).toEqual([]);
  });

  it('refuses two profiles for one user pool', () => {
    const members = { ...chat, userPools: [MembersUserPool], businessName: 'Riverside Tennis' };
    const { failures } = read({
      support: { Support },
      'support-chat': { SupportChat: profileClassWith({ chat: members }) },
      'support-night': { SupportNight: profileClassWith({ chat: { ...members, name: 'Night' } }, 'SupportNight') },
    });
    expect(failures).toEqual([
      'Profiles "support-chat" and "support-night" both answer the users of the user pool "members". One agent answers a pool: remove it from the "userPools" of the other.',
    ]);
  });

  it('refuses a user pool for an agent that takes a bound value, which no message from a phone brings', () => {
    const Refunder = agentClassWith({ connectors: [Billing.use().allow('refund', { reference: WaldeParam.fixed(WaldeParam.bound('paymentId')) })] }, 'Support');
    const filesWith = (members: object): Record<string, object> => ({
      support: { Support: Refunder },
      'support-chat': { SupportChat: profileClassWith({ agent: Refunder, chat: { ...chat, ...members } }) },
    });
    expect(read(filesWith({})).failures).toEqual([]);
    expect(read(filesWith({ userPools: [MembersUserPool], businessName: 'Riverside Tennis' })).failures).toEqual([
      'dev/cloud/src/agents/support-chat.ts: profile "support-chat" cannot answer the users of a user pool. The limit on "reference" of billing.refund takes the bound value "paymentId", which only code can give when it starts the chat.',
    ]);
  });

  it.each([
    ['neither class', { helper: 1 }],
    ['both classes', { Support, SupportChat: profileClassWith({}) }],
    ['two agents', { Support, Other: agentClassWith({}, 'Other') }],
    ['a tool', { GetOrder }],
  ])('refuses a file with %s', (_case, moduleNamespace) => {
    expect(read({ support: moduleNamespace }).failures).toEqual([
      'dev/cloud/src/agents/support.ts: The file must export exactly one class that extends WaldeAgent or WaldeAgentProfile.',
    ]);
  });

  it('checks the tools of an agent together, and the handles of the project together', () => {
    expect(read({ support: { Support: agentClassWith({ tools: [GetOrder, RecordRefund, GetOrder] }) } }).failures).toEqual([
      'Agent "support" has two tools named "get_order": both from its own list. Keep one.',
    ]);
    expect(read({
      support: { Support },
      'support-chat': { SupportChat: profileClassWith({ chat }) },
      'support-night': { SupportNight: profileClassWith({ chat }, 'SupportNight') },
    }).failures).toEqual([
      'Profiles "support-chat" and "support-night" have chat names that people would write the same way on WhatsApp: "@support". Change one.',
    ]);
  });

  it('says who receives the notes of an agent, and refuses them for a CLI that would not push them', () => {
    const files = { support: { Support: agentClassWith({ tools: [WaldeInbox.note({ to: WaldeUser.root() })] }) } };
    const { answer: { agents: [agent] } } = read(files);
    expect(agent).toMatchObject({ tools: [], note: { recipient: { kind: 'root' }, source: { kind: 'own' } } });

    const { answer, failures } = read(files, {});
    expect(answer.agents).toEqual([]);
    expect(failures).toEqual(['The agent "support" leaves notes, which this version of the Walde CLI does not know. Update the CLI.']);
  });

  it('says what an agent needs of its model, and refuses the needs for a CLI that would not push them', () => {
    const files = { support: { Support: agentClassWith({ tools: [GetOrder.optional(), ReadSheet.optional(), WaldeFileView.pdfs(), WaldeFileView.pdfs()] }) } };
    const { answer: { agents: [agent] } } = read(files);
    expect(agent!.tools.map(({ toolName }) => toolName)).toEqual(['get_order', 'read_sheet']);
    expect(agent!.modelNeeds).toEqual([{ tool: 'read_sheet', needs: ['images'], required: false, step: null }, { tool: null, needs: ['pdfs'], required: true, step: null }]);
    expect(read({ support: { Support } }).answer.agents[0]).not.toHaveProperty('modelNeeds');

    const { answer, failures } = read(files, { pushesNotes: true });
    expect(answer.agents).toEqual([]);
    expect(failures).toEqual(['The agent "support" says what it needs of its model, which this version of the Walde CLI does not know. Update the CLI.']);
    // An older CLI goes on with an agent that needs nothing.
    expect(read({ support: { Support: agentClassWith({ tools: [GetOrder.optional()] }) } }, {}).failures).toEqual([]);
  });

  it('answers the tools of connectors that an agent allows, and reports a use that breaks a rule', () => {
    const { answer, failures } = read({
      support: { Support: agentClassWith({ connectors: [Stripe.use().allow('listPrices')] }) },
      empty: { Empty: agentClassWith({ connectors: [Stripe.use()] }, 'Empty') },
    });

    expect(answer.agents.map(({ name, connectors }) => [name, labelsOf(connectors)])).toEqual([['support', ['stripe.listPrices']]]);
    expect(failures).toEqual(['The agent "empty" uses the connector "stripe" and allows none of its tools. Add .allow(\'<tool>\').']);
  });

  it('refuses the uses of connectors of a project that an older CLI reads', () => {
    const failures: string[] = [];
    readAgentsModule({
      files: [{ moduleNamespace: { Support: agentClassWith({ connectors: [Stripe.use().allow('listPrices')] }) }, filePath: `${AGENTS}/support.ts` }],
      projectTools: PROJECT_TOOLS,
      projectSkills: PROJECT_SKILLS,
      report: (_filePath, error) => failures.push((error as Error).message),
    });

    expect(failures).toEqual(['The agent "support" uses connectors, which this version of the Walde CLI does not know. Update the CLI.']);
  });
});
