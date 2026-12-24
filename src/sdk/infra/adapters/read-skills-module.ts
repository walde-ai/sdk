import { type NamedToolClass, SkillDefinitionReader } from '@/sdk/domain/entities/skill-definition-reader';
import { ReadSkillsModule, skillDescriptorOf } from '@/sdk/domain/interactors/cloud/read-skills-module';
import type { CloudSkillDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

import { FileSkillDocumentReader } from './file-skill-document-reader';

/**
 * The skill of a file as plain data, its `SKILL.md` read from the disk. The
 * push's generated descriptor entry calls it inside the child process.
 */
export function readSkillsModule(moduleNamespace: object, filePath: string, projectTools: readonly NamedToolClass[]): CloudSkillDescriptor {
  const definition = new ReadSkillsModule(new SkillDefinitionReader(), new FileSkillDocumentReader())
    .execute(moduleNamespace, filePath, projectTools);
  return skillDescriptorOf(definition, filePath);
}
