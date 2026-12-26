import { maskCompletionTokens } from './mask-completion-tokens';

/**
 * A JSON Web Token anywhere in a text, also one that was cut within its
 * signature. The engine masks by the same rule, and a test compares the two.
 */
const WEB_TOKEN = /(?<![A-Za-z0-9_-])[A-Za-z0-9_-]+\.eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g;

const MASK = '[token]';

/** A text without the token that completes a step and the one that opens the files of its case. People and models read what a step posts. */
export function maskStepSecrets(text: string): string {
  return maskCompletionTokens(text).replace(WEB_TOKEN, MASK);
}
