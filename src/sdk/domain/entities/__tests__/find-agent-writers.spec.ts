import { describe, expect, it } from 'vitest';

import { type StepWithFields, findAgentWriters } from '../find-agent-writers';

const agent = (key: string, members: Partial<StepWithFields> = {}): StepWithFields => ({ key, kind: 'agent', reads: [], writes: [], ...members });

/** A loop over a list of the state, which keeps these fields of each result. */
const loop = (path: readonly string[], collect: { readonly field: string; readonly fields: readonly string[] } | null = null) => ({ path, collect });

describe('findAgentWriters', () => {
  const reader = agent('refund', { reads: [{ field: 'payment' }] });

  it('finds every agent that writes the field of the state, before loops and in a definition that has them', () => {
    const steps = [agent('classify', { writes: ['payment'] }), { ...agent('load', { writes: ['payment'] }), kind: 'task' as const }, reader, agent('correct', { writes: ['payment'], forEach: null })];
    const expected = { source: { field: 'payment', list: null }, writers: ['classify', 'correct'] };
    expect(findAgentWriters({ steps, reader, name: 'payment' })).toEqual(expected);
    expect(findAgentWriters({ steps, reader: { ...reader, reads: [{ field: 'payment', source: 'state' }], forEach: loop(['orders']) }, name: 'payment' })).toEqual(expected);
  });

  it('finds the agent of a loop that collects into the field, beside one that writes it as a whole', () => {
    const lists = agent('refund', { reads: [{ field: 'payments', source: 'state' }] });
    const steps = [
      agent('find', { forEach: loop(['orders'], { field: 'payments', fields: ['id'] }) }),
      { ...agent('look-up', { forEach: loop(['orders'], { field: 'payments', fields: ['id'] }) }), kind: 'task' as const },
      agent('other', { forEach: loop(['orders'], { field: 'refused', fields: ['id'] }) }),
      agent('nothing', { forEach: loop(['payments']) }),
      agent('replace', { writes: ['payments'] }),
      lists,
    ];
    expect(findAgentWriters({ steps, reader: lists, name: 'payments' }).writers).toEqual(['find', 'replace']);
  });

  describe('for a value that comes from an item', () => {
    const collects = (...fields: readonly string[]) => agent('find', { forEach: loop(['orders'], { field: 'payments', fields }) });
    const ofItem = agent('refund', { reads: [{ field: 'payment', source: 'item-field' }], forEach: loop(['payments']) });

    it('looks at the list and not at the field of the state with the same name', () => {
      const steps = [agent('classify', { writes: ['payment'] }), agent('replace', { writes: ['payments'] }), ofItem];
      expect(findAgentWriters({ steps, reader: ofItem, name: 'payment' })).toEqual({ source: { field: 'payments', list: 'payments' }, writers: ['replace'] });
    });

    it('counts an agent that collects this field of the items, and none that collects others', () => {
      expect(findAgentWriters({ steps: [collects('payment', 'reason'), ofItem], reader: ofItem, name: 'payment' }).writers).toEqual(['find']);
      expect(findAgentWriters({ steps: [collects('reason'), ofItem], reader: ofItem, name: 'payment' }).writers).toEqual([]);
    });

    it('counts any collected field for the whole item', () => {
      const whole = agent('refund', { reads: [{ field: 'item', source: 'item' }], forEach: loop(['payments']) });
      expect(findAgentWriters({ steps: [collects('reason'), whole], reader: whole, name: 'item' }).writers).toEqual(['find']);
    });

    it('takes the field of the state that a nested list is in', () => {
      const nested = { ...ofItem, forEach: loop(['order', 'payments']) };
      const steps = [agent('classify', { writes: ['order'] }), agent('replace', { writes: ['payments'] }), nested];
      expect(findAgentWriters({ steps, reader: nested, name: 'payment' })).toEqual({ source: { field: 'order', list: 'order.payments' }, writers: ['classify'] });
    });
  });
});
