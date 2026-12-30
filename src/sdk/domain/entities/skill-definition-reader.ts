import { cloudFileError, nameOfClassFile, readClassOfFile } from './cloud-class-file';
import { cloudSourcePathOf } from './cloud-source-path';
import { isWaldeFileViewRequirement } from './file-view';
import { NOTE_TOOL_NAME, isWaldePlatformTool } from './inbox';
import { readNoteRecipient } from './note-recipient-reader';
import { RESOURCE_NAME_PATTERN } from './resource-names';
import { type WaldeSkill, type WaldeSkillClass, type WaldeSkillFile, isWaldeSkillClass } from './skill';
import type { SkillDefinition } from './skill-definition';
import { MAX_SKILL_TEXT_LENGTH, parseSkillDocument, skillDocumentPathOf } from './skill-document';
import { type WaldeToolClass, isWaldeOptionalTool } from './tool';
import { isToolList } from './tool-list-entry';
import { toolNameOfClass } from './tool-name';

/** The name a file may not take: the model opens the instructions as `SKILL.md`. */
const RESERVED_FILE_NAME = 'skill';

/** A tool of the project with the name its file gives it. */
export interface NamedToolClass {
  readonly toolClass: WaldeToolClass;
  readonly toolName: string;
}

/** What a skill is read from beside its class: the reader itself reads no disk. */
export interface SkillSources {
  readonly filePath: string;
  /** The text of the skill's `SKILL.md`; null when there is none. */
  readonly document: string | null;
  /** The tools of the project, which name the ones a skill lists. */
  readonly projectTools: readonly NamedToolClass[];
}

function readFiles(skill: WaldeSkill, skillName: string, filePath: string): readonly WaldeSkillFile[] {
  const declared: unknown = skill.files;
  if (!Array.isArray(declared)) {
    throw cloudFileError(filePath, `"files" of skill "${skillName}" must be a list of { name, text }.`);
  }
  const names = new Set<string>();
  return Object.freeze(declared.map((entry: unknown): WaldeSkillFile => {
    const { name, text } = (typeof entry === 'object' && entry !== null ? entry : {}) as Record<string, unknown>;
    if (typeof name !== 'string' || !RESOURCE_NAME_PATTERN.test(name)) {
      throw cloudFileError(filePath, `a file of skill "${skillName}" is named ${JSON.stringify(name) ?? 'nothing'}. A name has 1 to 60 lowercase letters, digits, or inner dashes, without the extension.`);
    }
    if (name === RESERVED_FILE_NAME) {
      throw cloudFileError(filePath, `skill "${skillName}" cannot have a file named "${name}".`);
    }
    if (names.has(name)) {
      throw cloudFileError(filePath, `skill "${skillName}" has two files named "${name}".`);
    }
    names.add(name);
    if (typeof text !== 'string' || text.trim() === '') {
      throw cloudFileError(filePath, `file "${name}" of skill "${skillName}" has no text.`);
    }
    if (text.length > MAX_SKILL_TEXT_LENGTH) {
      throw cloudFileError(filePath, `file "${name}" of skill "${skillName}" has ${text.length} characters; the limit is ${MAX_SKILL_TEXT_LENGTH}. Split it.`);
    }
    return Object.freeze({ name, text });
  }));
}

function readToolNames(skill: WaldeSkill, skillName: string, sources: SkillSources): readonly string[] {
  const declared: unknown = skill.tools;
  if (!isToolList(declared)) {
    throw cloudFileError(sources.filePath, `"tools" of skill "${skillName}" must list classes that extend WaldeTool.`);
  }
  return Object.freeze(declared.flatMap((entry): string[] => {
    if (isWaldeFileViewRequirement(entry)) {
      return [];
    }
    if (isWaldePlatformTool(entry)) {
      readNoteRecipient(entry, { filePath: sources.filePath, owner: `skill "${skillName}"` });
      return [NOTE_TOOL_NAME];
    }
    const toolClass = isWaldeOptionalTool(entry) ? entry.toolClass : entry;
    return [sources.projectTools.find((tool) => tool.toolClass === toolClass)?.toolName ?? toolNameOfClass(toolClass)];
  }));
}

/**
 * `SkillDefinitionReader` turns a skill into data, as `ToolDefinitionReader`
 * does for tools. `fromModule` applies the rules of the file and `fromClass`
 * those of the members and of `SKILL.md`, whose text the caller gives. Both
 * throw `WaldeConfigurationError` on the first broken rule, with a message
 * that starts with the file to correct.
 */
export class SkillDefinitionReader {
  fromModule(moduleNamespace: object, sources: SkillSources): SkillDefinition {
    const skillClass = readClassOfFile({
      moduleNamespace,
      filePath: sources.filePath,
      baseClassName: 'WaldeSkill',
      isClass: isWaldeSkillClass,
    });
    return this.fromClass(skillClass, sources);
  }

  fromClass(skillClass: WaldeSkillClass, sources: SkillSources): SkillDefinition {
    const { filePath } = sources;
    const name = nameOfClassFile(filePath);
    const skill = this.instantiate(skillClass, name, filePath);
    if ('connectors' in skill) {
      throw cloudFileError(filePath, `skill "${name}" declares "connectors". List the connector on the agent or on the step.`);
    }
    const toolNames = readToolNames(skill, name, sources);
    const files = readFiles(skill, name, filePath);
    const documentPath = skillDocumentPathOf(filePath);
    if (sources.document === null) {
      throw cloudFileError(filePath, `skill "${name}" has no instructions. Write ${cloudSourcePathOf(documentPath)}.`);
    }
    const document = parseSkillDocument(sources.document, documentPath);
    if (document.name !== name) {
      throw cloudFileError(documentPath, `"name" is "${document.name}"; it must be "${name}", the name of the skill's file.`);
    }
    return Object.freeze({ name, skillClass, description: document.description, text: document.text, files, toolNames });
  }

  private instantiate(skillClass: WaldeSkillClass, name: string, filePath: string): WaldeSkill {
    try {
      return new skillClass();
    } catch (error) {
      throw cloudFileError(filePath, `skill "${name}" cannot be created: ${error instanceof Error ? error.message : String(error)}`);
    }
  }
}
