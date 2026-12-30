import { cloudFileError } from './cloud-class-file';
import { isWaldeFileViewRequirement } from './file-view';
import { type WaldeNoteRecipient, isWaldePlatformTool } from './inbox';
import { WALDE_MODEL_CAPABILITIES, type WaldeModelCapability } from './model-capability';
import { readNoteRecipient } from './note-recipient-reader';
import type { NamedToolClass } from './skill-definition-reader';
import { isWaldeOptionalTool, isWaldeToolClass } from './tool';
import { type WaldeToolListEntry, isToolList } from './tool-list-entry';

/** Whose list of tools is read, and the tools it may name. */
export interface ToolListSources {
  readonly filePath: string;
  /** The class with the list, as a refusal names it: `agent "support"`. */
  readonly owner: string;
  /** The tools of the project, which name the ones of the list. */
  readonly projectTools: readonly NamedToolClass[];
}

/** A tool on a list, and whether the agent can do without it. */
export interface ListedTool extends NamedToolClass {
  readonly isRequired: boolean;
}

/** A list of tools as data. */
export interface ToolList {
  /** The classes of the project. */
  readonly tools: readonly ListedTool[];
  /** Who receives the notes of each note tool. */
  readonly notes: readonly WaldeNoteRecipient[];
  /** The parts of the built-in viewing of files that the list requires, each once. */
  readonly fileViewing: readonly WaldeModelCapability[];
}

/**
 * The classes under the names of the project's files, and apart from them the
 * tools that Walde runs. A class no file exports is refused: its description
 * and its schemas were never checked.
 */
export function nameTools(declared: readonly WaldeToolListEntry[], sources: ToolListSources): ToolList {
  const { filePath, owner, projectTools } = sources;
  const listed = declared.flatMap((entry) => {
    if (isWaldeToolClass(entry)) {
      return [{ toolClass: entry, isRequired: true }];
    }
    return isWaldeOptionalTool(entry) ? [{ toolClass: entry.toolClass, isRequired: false }] : [];
  });
  const tools = listed.map(({ toolClass, isRequired }) => {
    const tool = projectTools.find((candidate) => candidate.toolClass === toolClass);
    if (tool === undefined) {
      throw cloudFileError(filePath, `"tools" of ${owner} lists the class "${toolClass.name}", which no file of dev/cloud/src/tools exports.`);
    }
    return Object.freeze({ toolClass, toolName: tool.toolName, isRequired });
  });
  const notes = declared.filter(isWaldePlatformTool).map((note) => readNoteRecipient(note, sources));
  const viewed = declared.filter(isWaldeFileViewRequirement).map(({ of }) => of);
  const fileViewing = WALDE_MODEL_CAPABILITIES.filter((capability) => viewed.includes(capability));
  return { tools: Object.freeze(tools), notes: Object.freeze(notes), fileViewing: Object.freeze(fileViewing) };
}

/** The member `tools` as a class declares it, with the names of its files. */
export function readToolList(declared: unknown, sources: ToolListSources): ToolList {
  if (!isToolList(declared)) {
    throw cloudFileError(sources.filePath, `"tools" of ${sources.owner} must list classes that extend WaldeTool.`);
  }
  return nameTools(declared, sources);
}
