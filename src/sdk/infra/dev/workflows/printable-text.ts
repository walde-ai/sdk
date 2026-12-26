/** What a terminal obeys: the controls, the line separators of Unicode, and the characters that turn the direction of a text. */
const OBEYED = /[\u0000-\u001f\u007f-\u009f\u061c\u200e\u200f\u2028-\u202e\u2066-\u2069]/g;

/**
 * A text of a case for one line of the terminal, as the `walde case` commands
 * print it. A line break becomes a space, and every other character that a
 * terminal obeys becomes its visible form, so a message from outside cannot
 * rewrite the lines of the server.
 */
export function printableText(text: string): string {
  return text
    .split(/\r\n|\n|\r/)
    .join(' ')
    .replace(OBEYED, (character) => `\\u${character.charCodeAt(0).toString(16).padStart(4, '0')}`);
}
