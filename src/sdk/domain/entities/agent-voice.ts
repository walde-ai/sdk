/** How an agent sounds when it speaks. What it knows and does stays in the agent. */
export interface WaldeAgentVoice {
  /** Walde's default when absent. */
  readonly speaker?: 'feminine' | 'masculine';
  /** Manner and pronunciation, at most 4,000 characters, such as `Read order numbers digit by digit.` */
  readonly instructions?: string;
}

/** The most characters of a voice's `instructions`. `packages/api` has the same limit. */
export const MAX_VOICE_INSTRUCTIONS_LENGTH = 4_000;

const SPEAKERS: readonly unknown[] = ['feminine', 'masculine'] satisfies readonly WaldeAgentVoice['speaker'][];
const MEMBERS: readonly string[] = ['speaker', 'instructions'] satisfies readonly (keyof WaldeAgentVoice)[];

function isSpeaker(value: unknown): value is WaldeAgentVoice['speaker'] {
  return value === undefined || SPEAKERS.includes(value);
}

/**
 * Reads the member `voice` of a profile. What is not declared stays out: the
 * platform fills in its defaults when the agent speaks, so that they can
 * improve without a push.
 */
export function readAgentVoice(declared: unknown): { readonly voice: WaldeAgentVoice } | { readonly problem: string } {
  if (typeof declared !== 'object' || declared === null || Array.isArray(declared)) {
    return { problem: 'must be an object with "speaker" and "instructions", both optional.' };
  }
  const stranger = Object.keys(declared).find((name) => !MEMBERS.includes(name));
  if (stranger !== undefined) {
    return { problem: `has the member "${stranger}". Only "speaker" and "instructions" are known.` };
  }
  const { instructions, speaker } = declared as Readonly<Record<string, unknown>>;
  if (!isSpeaker(speaker)) {
    return { problem: 'needs the "speaker" "feminine" or "masculine", or none.' };
  }
  if (instructions !== undefined && (typeof instructions !== 'string' || instructions.length > MAX_VOICE_INSTRUCTIONS_LENGTH)) {
    return { problem: `needs "instructions" of at most ${MAX_VOICE_INSTRUCTIONS_LENGTH} characters, or none.` };
  }
  return { voice: Object.freeze({ ...(speaker === undefined ? {} : { speaker }), ...(instructions === undefined ? {} : { instructions }) }) };
}
