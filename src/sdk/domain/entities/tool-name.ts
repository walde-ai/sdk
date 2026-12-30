import { pascalToKebab } from './resource-names';

/** The names the harness gives its own tools, which no tool of a project may take. */
export const RESERVED_TOOL_NAMES: readonly string[] = Object.freeze(['message_user', 'terminate_task', 'skill', 'view_file', 'list_files']);

/** The prefix of the tools that work on a case. */
export const RESERVED_TOOL_NAME_PREFIX = 'case_';

/** The most characters of a tool's description. */
export const MAX_TOOL_DESCRIPTION_LENGTH = 4000;

/** The name the model sees for a tool: its file's name with underscores, `get-order` as `get_order`. */
export function toolNameOf(fileName: string): string {
  return fileName.split('-').join('_');
}

/** The name the model sees for a tool known by its class alone: `GetOrder` as `get_order`. */
export function toolNameOfClass(toolClass: { readonly name: string }): string {
  return toolNameOf(pascalToKebab(toolClass.name));
}

/** Why a tool may not take a name, as the rest of the message after the file; null when it may. */
export function refusedToolNameReason(toolName: string): string | null {
  if (RESERVED_TOOL_NAMES.includes(toolName) || toolName.startsWith(RESERVED_TOOL_NAME_PREFIX)) {
    const reserved = RESERVED_TOOL_NAMES.map((name) => `"${name}"`).join(', ');
    return `The tool name "${toolName}" is reserved. Reserved are ${reserved}, and every name that starts with "${RESERVED_TOOL_NAME_PREFIX}". Rename the file.`;
  }
  if (toolName.includes('__')) {
    return `The tool name "${toolName}" has a double underscore, which belongs to the tools of a connector. Rename the file.`;
  }
  return null;
}
