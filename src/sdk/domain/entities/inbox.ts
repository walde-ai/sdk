import type { WaldeAllUsers, WaldeRootUser, WaldeUserByEmail, WaldeUserFromInput } from './auth/walde-user';

/** The name under which the model sees the note tool. */
export const NOTE_TOOL_NAME = 'leave_note';

const NOTE_TOOL = 'inbox-note';

/** Who can receive the notes of an agent. */
export type WaldeNoteRecipient = WaldeRootUser | WaldeAllUsers | WaldeUserByEmail | WaldeUserFromInput;

/** A tool that Walde itself runs. It stands in `tools` beside the classes of the project, and has no code and no grants. */
export type WaldePlatformTool = { readonly platformTool: typeof NOTE_TOOL; readonly to: WaldeNoteRecipient };

/** What agents can do with the Inbox of the hub. */
export const WaldeInbox = Object.freeze({
  /**
   * A tool by which the agent leaves notes, which `to` reads in the Inbox.
   * The model writes the title and the text, and cannot change who receives them.
   */
  note({ to }: { readonly to: WaldeNoteRecipient }): WaldePlatformTool {
    return Object.freeze({ platformTool: NOTE_TOOL, to });
  },
});

/** Whether a value is a tool that Walde runs, whatever its members hold. */
export function isWaldePlatformTool(value: unknown): value is WaldePlatformTool {
  return typeof value === 'object' && value !== null && (value as { readonly platformTool?: unknown }).platformTool === NOTE_TOOL;
}
