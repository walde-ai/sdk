import { describe, expect, it } from 'vitest';

import type { AgentDefinition } from '../agent-definition';
import { composeAgent } from '../composed-agent';
import { WaldeUser } from '../auth/walde-user';
import { GetOrder, ReadSheet, RecordRefund, Refunds, Support } from './agent-fixtures';

const getOrder = { toolClass: GetOrder, toolName: 'get_order', isRequired: true };
const recordRefund = { toolClass: RecordRefund, toolName: 'record_refund', isRequired: true };
const refunds = { name: 'refunds', skillClass: Refunds, tools: [recordRefund], notes: [], fileViewing: [] };
const NO_TOOLS = { tools: [], notes: [], fileViewing: [] };

function agentWith(members: Partial<AgentDefinition>): AgentDefinition {
  return { name: 'support', agentClass: Support, instructions: 'You help.', ...NO_TOOLS, skills: [], connectors: [], ...members };
}

describe('composeAgent', () => {
  it('names the place each tool came from and joins the grants', () => {
    expect(composeAgent(agentWith({ tools: [getOrder], skills: [refunds] }))).toEqual({
      name: 'support',
      tools: [
        { ...getOrder, needs: [], source: { kind: 'own' } },
        { ...recordRefund, needs: [], source: { kind: 'skill', name: 'refunds' } },
      ],
      note: null,
      skills: [refunds],
      permissions: [{ kind: 'store', name: 'orders', capabilities: ['read', 'write'] }],
      fileViewing: [],
      modelNeeds: [],
    });
  });

  it('accepts an agent of instructions alone', () => {
    expect(composeAgent(agentWith({}))).toMatchObject({ tools: [], skills: [], permissions: [] });
  });

  it.each([
    ['its own list and a skill', { tools: [recordRefund], skills: [refunds] },
      'Agent "support" has two tools named "record_refund": one from its own list, one from the skill "refunds". Keep one.'],
    ['two skills', { skills: [refunds, { ...refunds, name: 'returns' }] },
      'Agent "support" has two tools named "record_refund": one from the skill "refunds", one from the skill "returns". Keep one.'],
    ['one list', { tools: [getOrder, getOrder] },
      'Agent "support" has two tools named "get_order": both from its own list. Keep one.'],
    ['two classes with one name', { tools: [getOrder, { ...recordRefund, toolName: 'get_order' }] },
      'Agent "support" has two tools named "get_order": both from its own list. Keep one.'],
  ])('refuses the same tool from %s', (_case, members, message) => {
    expect(() => composeAgent(agentWith(members))).toThrow(new Error(message));
  });

  it('adds the tools of a step behind those of the agent, with their grants', () => {
    expect(composeAgent(agentWith({ tools: [getOrder] }), { name: 'classify', tools: [recordRefund], notes: [], fileViewing: [] })).toMatchObject({
      tools: [{ ...getOrder, source: { kind: 'own' } }, { ...recordRefund, source: { kind: 'step', name: 'classify' } }],
      permissions: [{ kind: 'store', name: 'orders', capabilities: ['read', 'write'] }],
    });
  });

  it.each([
    ['the own list of the agent', { tools: [getOrder] }, [getOrder],
      'Step "classify" and agent "support" both have a tool named "get_order": one from the step, one from the agent\'s own list. Keep one.'],
    ['a skill of the agent', { skills: [refunds] }, [recordRefund],
      'Step "classify" and agent "support" both have a tool named "record_refund": one from the step, one from the agent\'s skill "refunds". Keep one.'],
    ['the list of the step twice', {}, [getOrder, getOrder],
      'Step "classify" has two tools named "get_order": both from its own list. Keep one.'],
  ])('refuses a tool of a step that is in %s', (_case, members, tools, message) => {
    expect(() => composeAgent(agentWith(members), { name: 'classify', tools, notes: [], fileViewing: [] })).toThrow(new Error(message));
  });

  describe('the note tool (#2041)', () => {
    const root = WaldeUser.root();
    const all = WaldeUser.all();
    const alerts = { ...refunds, ...NO_TOOLS, name: 'alerts', notes: [all] };

    it('says who receives the notes and which list says so, and adds no grant', () => {
      expect(composeAgent(agentWith({ notes: [root] }))).toMatchObject({ tools: [], note: { recipient: root, source: { kind: 'own' } }, permissions: [] });
      expect(composeAgent(agentWith({ skills: [alerts] })).note).toEqual({ recipient: all, source: { kind: 'skill', name: 'alerts' } });
      expect(composeAgent(agentWith({}), { name: 'classify', ...NO_TOOLS, notes: [root] }).note).toEqual({ recipient: root, source: { kind: 'step', name: 'classify' } });
    });

    it.each([
      ['its own list and a skill', { notes: [root], skills: [alerts] }, NO_TOOLS,
        'Agent "support" has two tools named "leave_note": one from its own list, one from the skill "alerts". Keep one.'],
      ['one list', { notes: [root, root] }, NO_TOOLS,
        'Agent "support" has two tools named "leave_note": both from its own list. Keep one.'],
      ['the agent and the step', { notes: [root] }, { ...NO_TOOLS, notes: [all] },
        'Step "classify" and agent "support" both have a tool named "leave_note": one from the step, one from the agent\'s own list. Keep one.'],
      ['a file of the project', { notes: [root], tools: [{ ...getOrder, toolName: 'leave_note' }] }, NO_TOOLS,
        'Agent "support" has two tools named "leave_note": both from its own list. Keep one.'],
    ])('is refused twice, from %s', (_case, members, step, message) => {
      expect(() => composeAgent(agentWith(members), { name: 'classify', ...step })).toThrow(new Error(message));
    });

    it('names a field of the input on the list of a step alone', () => {
      const byField = WaldeUser.fromInput('ownerEmail');
      expect(composeAgent(agentWith({}), { name: 'classify', ...NO_TOOLS, notes: [byField] }).note?.recipient).toEqual(byField);
      for (const members of [{ notes: [byField] }, { skills: [{ ...alerts, notes: [byField] }] }]) {
        expect(() => composeAgent(agentWith(members), { name: 'classify', ...NO_TOOLS })).toThrow(new Error(
          'Agent "support": WaldeUser.fromInput("ownerEmail") needs the input of a step. List the note on the step, or name another recipient.',
        ));
      }
    });
  });

  describe('what it needs of its model (#2257)', () => {
    const readSheet = { toolClass: ReadSheet, toolName: 'read_sheet', isRequired: true };
    const optional = { ...readSheet, isRequired: false };
    const sheets = { ...refunds, ...NO_TOOLS, name: 'sheets', tools: [optional], fileViewing: ['images'] as const };

    it('names the tools with needs in their order, then the viewing of files, and no tool without needs', () => {
      expect(composeAgent(agentWith({ tools: [getOrder, readSheet], fileViewing: ['images', 'pdfs'] }))).toMatchObject({
        modelNeeds: [{ tool: 'read_sheet', needs: ['images'], required: true, step: null }, { tool: null, needs: ['images', 'pdfs'], required: true, step: null }],
        fileViewing: ['images', 'pdfs'],
      });
      expect(composeAgent(agentWith({ tools: [{ ...getOrder, isRequired: false }] })).modelNeeds).toEqual([]);
    });

    it('takes those of a skill as the agent\'s own, and names the step that adds one', () => {
      expect(composeAgent(agentWith({ skills: [sheets] })).modelNeeds).toEqual([
        { tool: 'read_sheet', needs: ['images'], required: false, step: null }, { tool: null, needs: ['images'], required: true, step: null },
      ]);
      expect(composeAgent(agentWith({ fileViewing: ['images'] }), { name: 'classify', tools: [optional], notes: [], fileViewing: ['images', 'pdfs'] })).toMatchObject({
        modelNeeds: [
          { tool: 'read_sheet', needs: ['images'], required: false, step: 'classify' },
          { tool: null, needs: ['images'], required: true, step: null },
          // The agent requires the images already.
          { tool: null, needs: ['pdfs'], required: true, step: 'classify' },
        ],
        fileViewing: ['images', 'pdfs'],
      });
    });

    it('refuses a tool that is listed twice, once optional and once not', () => {
      expect(() => composeAgent(agentWith({ tools: [readSheet, optional] }))).toThrow(new Error('Agent "support" has two tools named "read_sheet": both from its own list. Keep one.'));
    });
  });

  it('refuses the same skill twice, before its tools', () => {
    expect(() => composeAgent(agentWith({ skills: [refunds, refunds] }))).toThrow(new Error('Agent "support" lists the skill "refunds" twice.'));
  });
});
