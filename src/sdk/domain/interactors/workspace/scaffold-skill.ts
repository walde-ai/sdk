import * as path from 'path';

import { type Result, err, ok } from '@/std';
import { RESOURCE_NAME_PATTERN, kebabToPascal, pascalToKebab } from '@/sdk/domain/entities/resource-names';
import { skillDocumentPathOf } from '@/sdk/domain/entities/skill-document';
import type { IScaffoldingRepo } from '@/sdk/domain/ports/out/scaffolding-repo';

/** Where the skills of a project live, relative to its root. */
export const SKILLS_RELATIVE_PATH = 'dev/cloud/src/skills';

const PASCAL_NAME_PATTERN = /^[A-Z][A-Za-z0-9]*$/;

export interface ScaffoldSkillParams {
  /** The skill's PascalCase class name, `Refunds`. */
  readonly name: string;
  /** Absolute path to the project root (the folder containing walde.json). */
  readonly targetPath: string;
}

/** What the scaffold wrote: the class and the instructions, relative to the project root. */
export interface ScaffoldedSkill {
  readonly fileName: string;
  readonly documentFileName: string;
  readonly className: string;
}

function buildSkillFileContent(className: string): string {
  return [
    "import { WaldeSkill } from '@walde.ai/sdk';",
    '',
    '// `readonly tools = [...]` lists the tools that go with the skill, and',
    '// `readonly files = [{ name, text }]` the longer texts its instructions refer to.',
    `export class ${className} extends WaldeSkill {}`,
    '',
  ].join('\n');
}

function buildDocumentContent(skillName: string): string {
  return [
    '---',
    `name: ${skillName}`,
    'description: TODO say what the skill is for and when to load it.',
    '---',
    '',
    'TODO write the instructions the model follows once it has loaded the skill.',
    '',
  ].join('\n');
}

/**
 * `ScaffoldSkill` writes `dev/cloud/src/skills/<kebab>.ts` and the
 * `SKILL.md` in the folder beside it. When either exists it writes neither.
 */
export class ScaffoldSkill {
  constructor(private readonly scaffoldingRepo: IScaffoldingRepo) {}

  async execute(params: ScaffoldSkillParams): Promise<Result<ScaffoldedSkill, string>> {
    const { name, targetPath } = params;
    const kebab = typeof name === 'string' && PASCAL_NAME_PATTERN.test(name) ? pascalToKebab(name) : '';
    if (!RESOURCE_NAME_PATTERN.test(kebab) || kebabToPascal(kebab) !== name) {
      return err(`walde skill create requires --name to be the skill's PascalCase class name, at most 60 characters as a file name (Refunds); received "${name}".`);
    }
    const fileName = `${SKILLS_RELATIVE_PATH}/${kebab}.ts`;
    const documentFileName = skillDocumentPathOf(fileName);
    try {
      for (const candidate of [fileName, documentFileName]) {
        if (await this.scaffoldingRepo.fileExists(path.join(targetPath, candidate))) {
          return err(`${candidate} already exists.`);
        }
      }
      await this.scaffoldingRepo.createDirectory(path.dirname(path.join(targetPath, documentFileName)));
      await this.scaffoldingRepo.writeFile(path.join(targetPath, fileName), buildSkillFileContent(name));
      await this.scaffoldingRepo.writeFile(path.join(targetPath, documentFileName), buildDocumentContent(kebab));
      return ok({ fileName, documentFileName, className: name });
    } catch (error) {
      return err(error instanceof Error ? error.message : 'Failed to scaffold the skill');
    }
  }
}
