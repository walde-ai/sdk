/** What people read in the place of a token. */
export const COMPLETION_TOKEN_MASK = '[completion token]';

/** Also what is left of a token that was cut. The engine masks by the same rule. */
const TOKEN_OR_PART = /wct_[A-Za-z0-9_-]*/g;

/** A text without the token of a callback step: the message of a failed request can name its address, and people read it. */
export function maskCompletionTokens(text: string): string {
  return text.replace(TOKEN_OR_PART, COMPLETION_TOKEN_MASK);
}
