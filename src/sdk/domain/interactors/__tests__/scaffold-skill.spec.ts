import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { parseSkillDocument } from '@/sdk/domain/entities/skill-document';
import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';

describe('MakeWaldeWorkspace().skill().scaffold()', () => {
  let root: string;
  const scaffold = (name: string) => MakeWaldeWorkspace().skill({ name, path: root }).scaffold().resolve();
  const read = (file: string): string => fs.readFileSync(path.join(root, file), 'utf8');

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-skill-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes the class and a SKILL.md the push accepts', async () => {
    const files = { fileName: 'dev/cloud/src/skills/order-refunds.ts', documentFileName: 'dev/cloud/src/skills/order-refunds/SKILL.md' };
    expect((await scaffold('OrderRefunds')).unwrap()).toEqual({ ...files, className: 'OrderRefunds' });
    expect(read(files.fileName)).toContain('export class OrderRefunds extends WaldeSkill {}');
    expect(parseSkillDocument(read(files.documentFileName), files.documentFileName)).toEqual({
      name: 'order-refunds',
      description: 'TODO say what the skill is for and when to load it.',
      text: 'TODO write the instructions the model follows once it has loaded the skill.\n',
    });
  });

  it.each(['dev/cloud/src/skills/refunds.ts', 'dev/cloud/src/skills/refunds/SKILL.md'])('changes nothing when %s exists', async (file) => {
    fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true });
    fs.writeFileSync(path.join(root, file), 'mine');
    expect((await scaffold('Refunds')).unwrapErr()).toBe(`${file} already exists.`);
    expect(read(file)).toBe('mine');
    expect(fs.readdirSync(path.join(root, 'dev/cloud/src/skills'), { recursive: true }).filter((entry) => /\.(ts|md)$/.test(String(entry)))).toHaveLength(1);
  });

  it('refuses a name that is not a class name', async () => {
    expect((await scaffold('refunds')).unwrapErr()).toContain("requires --name to be the skill's PascalCase class name");
  });
});
