import { WaldeUserError } from './walde-user-error';

/** Every reason, with the message of its error: the platform sends the code alone. */
const MESSAGES = Object.freeze({
  'not-found': 'There is no such call.',
  'not-participant': 'This person may not call this agent.',
  'already-in-call': 'The person or the conversation is already in a call.',
  'conversation-ended': 'The conversation has ended.',
  'values-missing': 'The agent needs values that only code can give when it opens the conversation.',
  'reconnect-refused': 'The call has ended and takes no new offer.',
  'insufficient-credits': 'The account has too few credits for a call.',
  'agents-paused': 'The agents of the account are paused.',
  'busy': 'All lines are busy.',
  'not-available': 'Voice calls are not available.',
} as const);

/** Why a request about a voice call was refused: the platform's `calls/<reason>` codes without their prefix. */
export type WaldeCallErrorReason = keyof typeof MESSAGES;

export const WALDE_CALL_ERROR_REASONS = Object.freeze(Object.keys(MESSAGES) as readonly WaldeCallErrorReason[]);

/** Whether a string is one of {@link WALDE_CALL_ERROR_REASONS}. */
export function isWaldeCallErrorReason(value: string): value is WaldeCallErrorReason {
  return Object.hasOwn(MESSAGES, value);
}

/**
 * A request about a voice call that the platform refused. `not-found` also
 * stands for a call of somebody else and, for a new offer, for one that is
 * over. After `not-available` nobody can call at the moment, which is so
 * wherever voice calls are switched off.
 */
export class WaldeCallError extends WaldeUserError {
  /** After `already-in-call`, the open call when the person may read it; otherwise `''`. */
  readonly callId: string;
  /** After `busy`, when another attempt is worth it; 0 when the platform names no time. */
  readonly retryAfterSeconds: number;

  constructor(public readonly reason: WaldeCallErrorReason, details?: Record<string, unknown>) {
    super(MESSAGES[reason], { ...(details ?? {}), reason });
    this.name = 'WaldeCallError';
    this.callId = typeof details?.callId === 'string' ? details.callId : '';
    this.retryAfterSeconds = typeof details?.retryAfterSeconds === 'number' ? details.retryAfterSeconds : 0;
  }
}
