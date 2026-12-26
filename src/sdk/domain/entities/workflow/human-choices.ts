import type { WorkflowChoice } from './workflow-source';

const MIN_CHOICES = 2;
/** WhatsApp shows at most three buttons under a message. */
const MAX_CHOICES = 3;
/** The most characters (UTF-16 code units) of a button on WhatsApp. */
const MAX_LABEL_CHARS = 20;
const KEY_PATTERN = /^[a-z0-9-]{1,30}$/;
/** What starts a format on WhatsApp. */
const MARKUP = /[*_~`]/;
const CONTROL = /[\p{Cc}\p{Zl}\p{Zp}]/u;

export type ReadChoices =
  | { readonly ok: true; readonly choices: readonly WorkflowChoice[] }
  /** `reason` completes the sentence "The step has invalid choices: …". */
  | { readonly ok: false; readonly reason: string };

/** Reads what a human step declares as `choices`. None at all is an answer in the person's own words. */
export function readHumanChoices(declared: unknown): ReadChoices {
  if (typeof declared !== 'object' || declared === null || Array.isArray(declared)) {
    return invalid('they are not an object with a label for each key');
  }
  const choices = Object.entries(declared).map(([key, label]: [string, unknown]) => ({ key, label }));
  if (choices.length === 0) {
    return { ok: true, choices: [] };
  }
  if (choices.length < MIN_CHOICES || choices.length > MAX_CHOICES) {
    return invalid(choices.length === 1 ? 'there is only one' : `there are ${choices.length}`);
  }
  const problem = choices.map(problemOfChoice).find((found) => found !== null) ?? null;
  if (problem !== null) {
    return invalid(problem);
  }
  const read = choices as readonly WorkflowChoice[];
  const ambiguous = problemOfSameAnswers(read);
  return ambiguous === null ? { ok: true, choices: read } : invalid(ambiguous);
}

function problemOfChoice({ key, label }: { readonly key: string; readonly label: unknown }): string | null {
  if (!KEY_PATTERN.test(key)) {
    return `the key ${JSON.stringify(key)} is not 1 to 30 lowercase letters, digits or dashes`;
  }
  if (typeof label !== 'string') {
    return `the label of "${key}" is not a text`;
  }
  if (label.trim() === '') {
    return `the label of "${key}" is empty`;
  }
  if (label.length > MAX_LABEL_CHARS) {
    return `the label of "${key}" has ${label.length} characters`;
  }
  if (CONTROL.test(label)) {
    return `the label of "${key}" contains a line break or another control character`;
  }
  const markup = MARKUP.exec(label);
  return markup === null ? null : `the label of "${key}" contains ${markup[0]}`;
}

/** A person can also write the key or the label of a choice, so no text may name two of them. */
function problemOfSameAnswers(choices: readonly WorkflowChoice[]): string | null {
  const keysByAnswer = new Map<string, string>();
  for (const { key, label } of choices) {
    for (const answer of [key, label]) {
      const other = keysByAnswer.get(comparableAnswer(answer));
      if (other !== undefined && other !== key) {
        return `the answer "${answer}" could mean "${other}" or "${key}"`;
      }
      keysByAnswer.set(comparableAnswer(answer), key);
    }
  }
  return null;
}

/**
 * What is compared of an answer in writing: capitals, the space around it and
 * one full stop at its end make no difference. `matchChoice` of the platform
 * has the same rule, and a test there compares the two.
 */
export function comparableAnswer(text: string): string {
  return text.normalize('NFC').trim().replace(/\.$/, '').trimEnd().toLowerCase();
}

function invalid(reason: string): ReadChoices {
  return { ok: false, reason };
}
