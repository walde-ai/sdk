import { cloudFileError } from './cloud-class-file';

/** The file with a skill's instructions, in the folder named after the skill. */
export const SKILL_DOCUMENT_FILE = 'SKILL.md';

/** The most characters of a text the model reads in one piece. */
export const MAX_SKILL_TEXT_LENGTH = 100_000;

/** The most characters of a skill's description. */
export const MAX_SKILL_DESCRIPTION_LENGTH = 1024;

const HEADER_FENCE = '---';
const BYTE_ORDER_MARK = '\uFEFF';
/** A value YAML continues on the next lines, `|` or `>` with their modifiers. */
const BLOCK_VALUE_PATTERN = /^[|>][+-]?\d*[+-]?$/;
const QUOTES: readonly string[] = ['"', "'"];

/** What a `SKILL.md` says: the two members of its header, and the instructions after it. */
export interface SkillDocument {
  readonly name: string;
  readonly description: string;
  /** The instructions, without the header and with `\n` line ends. */
  readonly text: string;
}

/** The path of a skill's `SKILL.md`, from the path of its class: `skills/refunds.ts` as `skills/refunds/SKILL.md`. */
export function skillDocumentPathOf(skillFilePath: string): string {
  return `${skillFilePath.replace(/\.ts$/, '')}/${SKILL_DOCUMENT_FILE}`;
}

/** The value of a single-line member; null when it is absent, empty, or goes on over the next line. */
function readMember(header: readonly string[], member: string): string | null {
  const index = header.findIndex((line) => line.startsWith(`${member}:`));
  if (index === -1) {
    return null;
  }
  const value = header[index].slice(member.length + 1).trim();
  const next = header[index + 1];
  const continues = next !== undefined && /^\s+\S/.test(next);
  if (value === '' || continues || BLOCK_VALUE_PATTERN.test(value)) {
    return null;
  }
  const [first] = value;
  if (!QUOTES.includes(first)) {
    return value;
  }
  // An opening quote without its closing one is a value that spans lines.
  const unquoted = value.length > 1 && value.endsWith(first) ? value.slice(1, -1).trim() : '';
  return unquoted === '' ? null : unquoted;
}

/** What reading a `SKILL.md` answers: the document, or the first broken rule as a sentence without its file. */
export type SkillDocumentReading =
  | { readonly ok: true; readonly document: SkillDocument }
  | { readonly ok: false; readonly refusal: string };

/**
 * Reads a `SKILL.md`: a header between two `---` lines with `name` and
 * `description`, each on one line, then the instructions. One pair of quotes
 * around a value is removed, and other members of the header are left alone.
 */
export function readSkillDocument(source: string): SkillDocumentReading {
  const refused = (refusal: string): SkillDocumentReading => ({ ok: false, refusal });
  const lines = (source.startsWith(BYTE_ORDER_MARK) ? source.slice(1) : source).split(/\r?\n/);
  const isFence = (line: string): boolean => line.trimEnd() === HEADER_FENCE;
  const end = isFence(lines[0]) ? lines.findIndex((line, index) => index > 0 && isFence(line)) : -1;
  const header = end === -1 ? [] : lines.slice(1, end);
  const name = readMember(header, 'name');
  const description = readMember(header, 'description');
  if (name === null || description === null) {
    return refused('the file must start with a header that has "name" and "description", each on one line.');
  }
  if (description.length > MAX_SKILL_DESCRIPTION_LENGTH) {
    return refused(`"description" has ${description.length} characters; the limit is ${MAX_SKILL_DESCRIPTION_LENGTH}.`);
  }
  const text = lines.slice(end + 1).join('\n').replace(/^(?:[ \t]*\n)+/, '');
  if (text.trim() === '') {
    return refused('there are no instructions after the header.');
  }
  if (text.length > MAX_SKILL_TEXT_LENGTH) {
    return refused(`the instructions have ${text.length} characters; the limit is ${MAX_SKILL_TEXT_LENGTH}. Split them.`);
  }
  return { ok: true, document: Object.freeze({ name, description, text }) };
}

/** As `readSkillDocument`, throwing `WaldeConfigurationError` that names `documentPath` on the first broken rule. */
export function parseSkillDocument(source: string, documentPath: string): SkillDocument {
  const reading = readSkillDocument(source);
  if (!reading.ok) {
    throw cloudFileError(documentPath, reading.refusal);
  }
  return reading.document;
}
