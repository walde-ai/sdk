import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeUser } from '../auth/walde-user';
import { WaldeFileView } from '../file-view';
import { WaldeInbox } from '../inbox';
import { WaldeSkill, type WaldeSkillClass } from '../skill';
import { SkillDefinitionReader } from '../skill-definition-reader';
import { WaldeTool, type WaldeToolClass } from '../tool';

const FILE = '/home/anna/shop/dev/cloud/src/skills/refunds.ts';
const SOURCE = 'dev/cloud/src/skills/refunds.ts';
const DOCUMENT = '---\nname: refunds\ndescription: How to refund an order.\n---\n\n# Refunds\n';

class RecordRefund2 extends WaldeTool<unknown, string> {
  readonly description = 'Records a refund.';
  readonly inputSchema = z.object({});
  readonly outputSchema = z.string();
  async handler(): Promise<string> {
    return 'ok';
  }
}

/** A class `Refunds` with the members given. */
function skillWith(members: object): WaldeSkillClass {
  class Refunds extends WaldeSkill {
    constructor() {
      super();
      Object.assign(this, members);
    }
  }
  Object.defineProperty(Refunds, 'name', { value: 'Refunds' });
  return Refunds;
}

function read(members: object, options: { document?: string | null; projectTools?: { toolClass: WaldeToolClass; toolName: string }[] } = {}): unknown {
  return new SkillDefinitionReader().fromModule({ Refunds: skillWith(members) }, {
    filePath: FILE,
    document: options.document === undefined ? DOCUMENT : options.document,
    projectTools: options.projectTools ?? [],
  });
}

describe('SkillDefinitionReader', () => {
  it('answers the skill as data, each tool under the name its file gives it', () => {
    const files = [{ name: 'policy', text: 'Within 30 days.' }];
    expect(read({ tools: [RecordRefund2], files }, { projectTools: [{ toolClass: RecordRefund2, toolName: 'record_refund_2' }] })).toEqual({
      name: 'refunds',
      skillClass: expect.any(Function),
      description: 'How to refund an order.',
      text: '# Refunds\n',
      files,
      toolNames: ['record_refund_2'],
    });
  });

  it('names the note tool as the model sees it, and refuses one for no address', () => {
    expect(read({ tools: [WaldeInbox.note({ to: WaldeUser.root() })] })).toMatchObject({ toolNames: ['leave_note'] });
    expect(() => read({ tools: [WaldeInbox.note({ to: WaldeUser.email('anna') })] })).toThrow(new Error(`${SOURCE}: "anna" is not an email address.`));
  });

  it('names an optional tool as any other, and no tool for a required part of the viewing of files', () => {
    const projectTools = [{ toolClass: RecordRefund2, toolName: 'record_refund_2' }];
    expect(read({ tools: [RecordRefund2.optional(), WaldeFileView.images()] }, { projectTools })).toMatchObject({ toolNames: ['record_refund_2'] });
  });

  it('reads a skill of instructions alone', () => {
    expect(read({})).toMatchObject({ files: [], toolNames: [] });
  });

  it('applies the rules of a file with one class', () => {
    const reader = new SkillDefinitionReader();
    const sources = { filePath: FILE, document: DOCUMENT, projectTools: [] };
    expect(() => reader.fromModule({}, sources)).toThrow(`${SOURCE}: The file exports no class that extends WaldeSkill.`);
    class Refund extends WaldeSkill {}
    expect(() => reader.fromModule({ Refund }, sources)).toThrow(`${SOURCE}: For "refunds.ts" the class must be named "Refunds"; found "Refund".`);
  });

  it.each([
    ['a connector', { connectors: [] }, 'skill "refunds" declares "connectors". List the connector on the agent or on the step.'],
    ['a tool that is not a class', { tools: ['record_refund'] }, '"tools" of skill "refunds" must list classes that extend WaldeTool.'],
    ['a file named skill', { files: [{ name: 'skill', text: 'x' }] }, 'skill "refunds" cannot have a file named "skill".'],
    ['a repeated file', { files: [{ name: 'policy', text: 'x' }, { name: 'policy', text: 'y' }] }, 'skill "refunds" has two files named "policy".'],
    ['a file with its extension', { files: [{ name: 'policy.md', text: 'x' }] }, 'a file of skill "refunds" is named "policy.md". A name has 1 to 60 lowercase letters, digits, or inner dashes, without the extension.'],
    ['a file without text', { files: [{ name: 'policy', text: '' }] }, 'file "policy" of skill "refunds" has no text.'],
    ['a file over the limit', { files: [{ name: 'policy', text: 'x'.repeat(120_331) }] }, 'file "policy" of skill "refunds" has 120331 characters; the limit is 100000. Split it.'],
  ])('refuses %s', (_case, members, message) => {
    expect(() => read(members)).toThrow(new Error(`${SOURCE}: ${message}`));
  });

  it('refuses a missing SKILL.md, and a name that is not the file\'s', () => {
    expect(() => read({}, { document: null })).toThrow(`${SOURCE}: skill "refunds" has no instructions. Write dev/cloud/src/skills/refunds/SKILL.md.`);
    expect(() => read({}, { document: DOCUMENT.replace('name: refunds', 'name: refund') })).toThrow(
      'dev/cloud/src/skills/refunds/SKILL.md: "name" is "refund"; it must be "refunds", the name of the skill\'s file.',
    );
  });
});
