import { describe, expect, it } from 'vitest';

import { MAX_SKILL_TEXT_LENGTH, parseSkillDocument, skillDocumentPathOf } from '../skill-document';

const PATH = '/home/anna/shop/dev/cloud/src/skills/refunds/SKILL.md';
const FILE = 'dev/cloud/src/skills/refunds/SKILL.md';
const BAD_HEADER = `${FILE}: the file must start with a header that has "name" and "description", each on one line.`;

const document = (header: string, text = '# Refunds\n'): string => `---\n${header}\n---\n\n${text}`;
const parse = (source: string): unknown => parseSkillDocument(source, PATH);

describe('parseSkillDocument', () => {
  it('answers the members of the header and the text after it', () => {
    expect(parse(document('name: refunds\ndescription: How to refund: the rules.\nlicense: MIT', '# Refunds\n\nRead the order first.\n'))).toEqual({
      name: 'refunds',
      description: 'How to refund: the rules.',
      text: '# Refunds\n\nRead the order first.\n',
    });
  });

  it('accepts Windows line ends and a byte order mark', () => {
    expect(parse(`\uFEFF${document('name: refunds\ndescription: How to refund.').replace(/\n/g, '\r\n')}`)).toEqual({
      name: 'refunds', description: 'How to refund.', text: '# Refunds\n',
    });
  });

  it('removes one pair of surrounding quotes', () => {
    expect(parse(document('name: \'refunds\'\ndescription: ""Now" is late"'))).toMatchObject({ name: 'refunds', description: '"Now" is late' });
  });

  it('keeps a rule line of the text', () => {
    expect(parse(document('name: refunds\ndescription: x', 'One\n---\nTwo'))).toMatchObject({ text: 'One\n---\nTwo' });
  });

  it.each([
    ['no header', '# Refunds'],
    ['an empty file', ''],
    ['a header that does not end', '---\nname: refunds\ndescription: x\n'],
    ['no name', document('description: x')],
    ['no description', document('name: refunds')],
    ['an empty description', document('name: refunds\ndescription:')],
    ['a description in a block', document('name: refunds\ndescription: |\n  Two\n  lines')],
    ['a folded description', document('name: refunds\ndescription: >-\n  Two\n  lines')],
    ['a description that goes on over the next line', document('name: refunds\ndescription: Two\n  lines')],
    ['a quote that does not close', document('name: refunds\ndescription: "Two')],
  ])('refuses %s', (_case, source) => {
    expect(() => parse(source)).toThrow(new Error(BAD_HEADER));
  });

  it('refuses a description over the limit', () => {
    expect(() => parse(document(`name: refunds\ndescription: ${'x'.repeat(1410)}`))).toThrow(`${FILE}: "description" has 1410 characters; the limit is 1024.`);
  });

  it('refuses a header without instructions, and instructions over the limit', () => {
    expect(() => parse(document('name: refunds\ndescription: x', ' \n\n'))).toThrow(`${FILE}: there are no instructions after the header.`);
    expect(parse(document('name: refunds\ndescription: x', 'x'.repeat(MAX_SKILL_TEXT_LENGTH)))).toMatchObject({ name: 'refunds' });
    expect(() => parse(document('name: refunds\ndescription: x', 'x'.repeat(120_331)))).toThrow(`${FILE}: the instructions have 120331 characters; the limit is 100000. Split them.`);
  });

  it('sits in the folder named after the class', () => {
    expect(skillDocumentPathOf('dev/cloud/src/skills/refunds.ts')).toBe(FILE);
  });
});
