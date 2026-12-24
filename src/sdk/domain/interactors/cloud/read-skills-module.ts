import { cloudFileError } from '@/sdk/domain/entities/cloud-class-file';
import { cloudSourcePathOf } from '@/sdk/domain/entities/cloud-source-path';
import type { SkillDefinition } from '@/sdk/domain/entities/skill-definition';
import { type NamedToolClass, SkillDefinitionReader } from '@/sdk/domain/entities/skill-definition-reader';
import { SKILL_DOCUMENT_FILE, skillDocumentPathOf } from '@/sdk/domain/entities/skill-document';
import type { CloudSkillDescriptor, CloudSkillFolder } from '@/sdk/domain/ports/out/cloud-descriptor-runner';
import type { ISkillDocumentReader } from '@/sdk/domain/ports/out/skill-document-reader';

/**
 * Reads a skill file and its `SKILL.md` into the skill's definition. Called
 * once per skill file by the push's generated descriptor entry and by
 * `WaldeDevServer`, so both apply one rule set.
 */
export class ReadSkillsModule {
  constructor(
    private readonly reader: SkillDefinitionReader,
    private readonly documentReader: ISkillDocumentReader,
  ) {}

  execute(moduleNamespace: object, filePath: string, projectTools: readonly NamedToolClass[]): SkillDefinition {
    const document = this.documentReader.read(skillDocumentPathOf(filePath));
    return this.reader.fromModule(moduleNamespace, { filePath, document, projectTools });
  }
}

/** A skill's definition as plain data, which the push's child process writes as JSON. */
export function skillDescriptorOf(definition: SkillDefinition, filePath: string): CloudSkillDescriptor {
  const { skillClass, ...data } = definition;
  return Object.freeze({ ...data, filePath, className: skillClass.name });
}

/**
 * Checks the folders beside the skill classes: a folder without a class
 * throws, and every file of a folder that is not part of the skill is one
 * warning.
 */
export function checkSkillFolders(skillFilePaths: readonly string[], folders: readonly CloudSkillFolder[]): readonly string[] {
  const withClass = new Set(skillFilePaths.map((filePath) => filePath.replace(/\.ts$/, '')));
  const orphan = folders.find((folder) => !withClass.has(folder.path));
  if (orphan !== undefined) {
    throw cloudFileError(
      `${orphan.path}/${SKILL_DOCUMENT_FILE}`,
      `there is no ${cloudSourcePathOf(`${orphan.path}.ts`)} beside this folder. Write the class, or remove the folder.`,
    );
  }
  return Object.freeze(folders.flatMap((folder) => folder.filePaths
    .filter((filePath) => filePath.slice(folder.path.length + 1) !== SKILL_DOCUMENT_FILE)
    .map((filePath) => `${cloudSourcePathOf(filePath)} is not part of the skill. Only ${SKILL_DOCUMENT_FILE} is read; declare longer texts in "files".`)));
}
