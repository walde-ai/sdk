/** The handle of Walde's own agent, which no chat of a project may take. */
export const RESERVED_AGENT_HANDLE = 'walde';

/**
 * The accents Unicode writes as marks of their own once a text is decomposed.
 * `packages/api` mirrors this module, and a parity test holds the two together,
 * so the module imports nothing.
 */
const COMBINING_MARKS = /[\u0300-\u036f]/g;

/**
 * The handle people reach a chat by on WhatsApp and Telegram, from the chat's
 * name: `Order support` as `order-support`. The empty string when the name has
 * neither a letter from a to z nor a digit.
 */
export function agentHandleOf(chatName: string): string {
  return chatName
    .normalize('NFD')
    .replace(COMBINING_MARKS, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

/** The name people see for an agent: its chat's, or the agent's own where there is no chat. */
export function agentDisplayNameOf(chat: { readonly name: string } | null, agentName: string): string {
  return chat === null || chat.name === '' ? agentName : chat.name;
}
