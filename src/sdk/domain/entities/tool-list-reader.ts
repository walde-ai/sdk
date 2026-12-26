import { cloudFileError } from './cloud-class-file';
import { type WaldeNoteRecipient, type WaldePlatformTool, isWaldePlatformTool } from './inbox';
import { readNoteRecipient } from './note-recipient-reader';
import type { NamedToolClass } from './skill-definition-reader';
import { type WaldeToolClass, isWaldeToolClass } from './tool';

/** Whose list of tools is read, and the tools it may name. */
export interface ToolListSources {
  readonly filePath: string;
  /** The class with the list, as a refusal names it: `agent "support"`. */
  readonly owner: string;
  /** The tools of the project, which name the ones of the list. */
  readonly projectTools: readonly NamedToolClass[];
}

/** A list of tools as data. */
export interface ToolList {
  /** The classes of the project. */
  readonly tools: readonly NamedToolClass[];
  /** Who receives the notes of each note tool. */
  readonly notes: readonly WaldeNoteRecipient[];
}

/**
 * The classes under the names of the project's files, and apart from them the
 * tools that Walde runs. A class no file exports is refused: its description
 * and its schemas were never checked.
 */
export function nameTools(declared: readonly (WaldeToolClass | WaldePlatformTool)[], sources: ToolListSources): ToolList {
  const { filePath, owner, projectTools } = sources;
  const tools = declared.filter(isWaldeToolClass).map((toolClass) => {
    const tool = projectTools.find((candidate) => candidate.toolClass === toolClass);
    if (tool === undefined) {
      throw cloudFileError(filePath, `"tools" of ${owner} lists the class "${toolClass.name}", which no file of dev/cloud/src/tools exports.`);
    }
    return Object.freeze({ toolClass, toolName: tool.toolName });
  });
  const notes = declared.filter(isWaldePlatformTool).map((note) => readNoteRecipient(note, sources));
  return { tools: Object.freeze(tools), notes: Object.freeze(notes) };
}

/** The member `tools` as a class declares it, with the names of its files. */
export function readToolList(declared: unknown, sources: ToolListSources): ToolList {
  if (!Array.isArray(declared) || !declared.every((tool) => isWaldeToolClass(tool) || isWaldePlatformTool(tool))) {
    throw cloudFileError(sources.filePath, `"tools" of ${sources.owner} must list classes that extend WaldeTool.`);
  }
  return nameTools(declared, sources);
}
