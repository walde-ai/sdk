import { describe, expect, it } from 'vitest';

import { AgentDefinitionReader } from '../agent-definition-reader';
import { GetOrder, PROJECT_SKILLS, PROJECT_TOOLS, RecordRefund, Refunds, Support, agentClassWith } from './agent-fixtures';
import { WaldeUser } from '../auth/walde-user';
import { WaldeInbox } from '../inbox';
import { WaldeSkill } from '../skill';
import { Stripe } from './connector-fixtures';

const FILE = '/home/anna/shop/dev/cloud/src/agents/support.ts';
const SOURCE = 'dev/cloud/src/agents/support.ts';
const SOURCES = { filePath: FILE, projectTools: PROJECT_TOOLS, projectSkills: PROJECT_SKILLS };

const read = (members: object, sources: Partial<typeof SOURCES> = {}): unknown =>
  new AgentDefinitionReader().fromModule({ Support: agentClassWith(members) }, { ...SOURCES, ...sources });

describe('AgentDefinitionReader', () => {
  it('answers the agent as data, its tools and skills under the names of their files', () => {
    expect(new AgentDefinitionReader().fromModule({ Support }, SOURCES)).toEqual({
      name: 'support',
      agentClass: Support,
      instructions: 'You answer questions about orders.',
      tools: [{ toolClass: GetOrder, toolName: 'get_order', isRequired: true }],
      notes: [],
      fileViewing: [],
      skills: [{ name: 'refunds', skillClass: Refunds, tools: [{ toolClass: RecordRefund, toolName: 'record_refund', isRequired: true }], notes: [], fileViewing: [] }],
      connectors: [],
    });
  });

  it('reads an agent of instructions alone, up to the limit', () => {
    expect(read({ instructions: 'x'.repeat(100_000) })).toMatchObject({ tools: [], skills: [] });
  });

  it('applies the rules of a file with one class', () => {
    expect(() => new AgentDefinitionReader().fromModule({ Helper: agentClassWith({}, 'Helper') }, SOURCES))
      .toThrow(`${SOURCE}: For "support.ts" the class must be named "Support"; found "Helper".`);
  });

  it.each([
    ['no instructions', { instructions: undefined }, '"instructions" of agent "support" must have 1 to 100000 characters.'],
    ['blank instructions', { instructions: ' \n' }, '"instructions" of agent "support" must have 1 to 100000 characters.'],
    ['instructions over the limit', { instructions: 'x'.repeat(100_001) }, '"instructions" of agent "support" must have 1 to 100000 characters.'],
    ['a tool that is no class', { tools: [new GetOrder()] }, '"tools" of agent "support" must list classes that extend WaldeTool.'],
    ['a skill that is a tool', { skills: [GetOrder] }, '"skills" of agent "support" must list classes that extend WaldeSkill.'],
    ['a connector class without use()', { connectors: [Stripe] }, '"connectors" of agent "support" must list uses of connectors, such as Stripe.use().allow(\'listPrices\').'],
    ['a use that is not in a list', { connectors: Stripe.use().allow('listPrices') }, '"connectors" of agent "support" must list uses of connectors, such as Stripe.use().allow(\'listPrices\').'],
  ])('refuses %s', (_case, members, message) => {
    expect(() => read(members)).toThrow(new Error(`${SOURCE}: ${message}`));
  });

  it('keeps the uses of connectors as they are declared, and none by default', () => {
    const use = Stripe.use().allow('listPrices');

    expect(read({ connectors: [use] }).connectors).toEqual([use]);
    expect(read({}).connectors).toEqual([]);
  });

  it('reads who receives the notes of its list and of its skills, apart from the classes', () => {
    class Alerts extends WaldeSkill {
      readonly tools = [WaldeInbox.note({ to: WaldeUser.all() }), RecordRefund];
    }
    const definition = read({ tools: [WaldeInbox.note({ to: WaldeUser.email('anna@example.com') }), GetOrder], skills: [Alerts] }, { projectSkills: [{ skillClass: Alerts, name: 'alerts' }] });

    expect(definition).toMatchObject({
      tools: [{ toolName: 'get_order' }], notes: [{ kind: 'email', email: 'anna@example.com' }],
      skills: [{ name: 'alerts', tools: [{ toolName: 'record_refund' }], notes: [{ kind: 'all' }] }],
    });
  });

  it.each([
    [WaldeUser.email('anna'), '"anna" is not an email address.'],
    [undefined, 'the note in "tools" of agent "support" names nobody. Write WaldeInbox.note({ to: WaldeUser.root() }), or another way to name a user.'],
    [{ kind: 'owner' }, 'the note in "tools" of agent "support" names nobody. Write WaldeInbox.note({ to: WaldeUser.root() }), or another way to name a user.'],
    [WaldeUser.fromInput(''), 'the note in "tools" of agent "support" names nobody. Write WaldeInbox.note({ to: WaldeUser.root() }), or another way to name a user.'],
  ])('refuses a note for %j', (to, message) => {
    expect(() => read({ tools: [WaldeInbox.note({ to: to as never })] })).toThrow(new Error(`${SOURCE}: ${message}`));
  });

  it('refuses a tool or a skill that no file of the project exports', () => {
    expect(() => read({ tools: [GetOrder] }, { projectTools: [] }))
      .toThrow(`${SOURCE}: "tools" of agent "support" lists the class "GetOrder", which no file of dev/cloud/src/tools exports.`);
    expect(() => read({ skills: [Refunds] }, { projectTools: [] }))
      .toThrow(`${SOURCE}: "tools" of skill "refunds" lists the class "RecordRefund", which no file of dev/cloud/src/tools exports.`);
    expect(() => read({ skills: [Refunds] }, { projectSkills: [] }))
      .toThrow(`${SOURCE}: "skills" of agent "support" lists the class "Refunds", which no file of dev/cloud/src/skills exports.`);
  });

  it('names an agent whose constructor throws', () => {
    class Support2 extends Support {
      constructor() {
        super();
        throw new Error('no key');
      }
    }
    expect(() => new AgentDefinitionReader().fromClass(Support2, SOURCES)).toThrow(`${SOURCE}: agent "support" cannot be created: no key`);
  });
});
