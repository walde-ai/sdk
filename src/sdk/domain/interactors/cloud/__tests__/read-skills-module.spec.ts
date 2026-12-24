import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeSkill } from '@/sdk/domain/entities/skill';
import { listSkillFiles, listSkillFolders, skillsDirectoryBeside } from '@/sdk/infra/adapters/cloud-source-files';
import { readSkillsModule } from '@/sdk/infra/adapters/read-skills-module';

import { checkSkillFolders } from '../read-skills-module';

class Refunds extends WaldeSkill {}

/** Over a real folder on disk, with the listers and the adapter the push uses. */
describe('the skills of a project', () => {
  let root: string;
  let skills: string;

  const write = (relativePath: string, text: string): void => {
    const filePath = path.join(skills, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, text);
  };
  const check = async (): Promise<readonly string[]> => checkSkillFolders(await listSkillFiles(skills), await listSkillFolders(skills));

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-skills-'));
    skills = skillsDirectoryBeside(path.join(root, 'dev/cloud/src/stores'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('are none when the directory is missing', async () => {
    expect(await listSkillFiles(skills)).toEqual([]);
    expect(await check()).toEqual([]);
  });

  it('are read with their SKILL.md into data that survives JSON', async () => {
    write('refunds.ts', '');
    write('refunds/SKILL.md', '---\nname: refunds\ndescription: How to refund.\n---\n# Refunds');
    const filePath = path.join(skills, 'refunds.ts');
    const descriptor = readSkillsModule({ Refunds }, filePath, []);
    expect(descriptor).toEqual({
      filePath, className: 'Refunds', name: 'refunds', description: 'How to refund.', text: '# Refunds', files: [], toolNames: [],
    });
    expect(JSON.parse(JSON.stringify(descriptor))).toEqual(descriptor);
    expect(await check()).toEqual([]);
  });

  it('refuse a class without a folder', () => {
    write('refunds.ts', '');
    expect(() => readSkillsModule({ Refunds }, path.join(skills, 'refunds.ts'), [])).toThrow(
      'dev/cloud/src/skills/refunds.ts: skill "refunds" has no instructions. Write dev/cloud/src/skills/refunds/SKILL.md.',
    );
  });

  it('refuse a folder without a class', async () => {
    write('refunds/SKILL.md', 'x');
    await expect(check()).rejects.toThrow(
      'dev/cloud/src/skills/refunds/SKILL.md: there is no dev/cloud/src/skills/refunds.ts beside this folder. Write the class, or remove the folder.',
    );
  });

  it('warn once about every other file of a folder, and ignore dot files and node_modules', async () => {
    write('refunds.ts', '');
    write('refunds/SKILL.md', 'x');
    write('refunds/notes.txt', 'x');
    write('refunds/deep/more.md', 'x');
    write('refunds/.DS_Store', 'x');
    write('.git/HEAD', 'x');
    write('node_modules/zod/index.js', 'x');
    expect(await check()).toEqual(['deep/more.md', 'notes.txt'].map((file) =>
      `dev/cloud/src/skills/refunds/${file} is not part of the skill. Only SKILL.md is read; declare longer texts in "files".`));
  });
});
