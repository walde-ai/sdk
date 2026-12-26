import { describe, expect, it } from 'vitest';

import { GetOrder, PROJECT_SKILLS, PROJECT_TOOLS, RecordRefund, Support, agentClassWith, profileClassWith } from '@/sdk/domain/entities/__tests__/agent-fixtures';
import { PROJECT_CONNECTORS, Stripe, labelsOf } from '@/sdk/domain/entities/__tests__/connector-fixtures';

import { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import { WaldeInbox } from '@/sdk/domain/entities/inbox';

import { readAgentsModule } from '../read-agents-module';

const AGENTS = '/shop/dev/cloud/src/agents';

function read(files: Record<string, object>, { pushesNotes }: { readonly pushesNotes?: boolean } = { pushesNotes: true }): { answer: ReturnType<typeof readAgentsModule>; failures: string[] } {
  const failures: string[] = [];
  const answer = readAgentsModule({
    files: Object.entries(files).map(([name, moduleNamespace]) => ({ moduleNamespace, filePath: `${AGENTS}/${name}.ts` })),
    projectTools: PROJECT_TOOLS,
    projectSkills: PROJECT_SKILLS,
    projectConnectors: PROJECT_CONNECTORS,
    pushesNotes,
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
