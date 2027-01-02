import { WaldeValidationError } from '@/sdk/domain/errors';

/** The channels on which a user of a site's user pool can link an account. */
export const SITE_USER_ACCOUNT_CHANNELS = Object.freeze(['whatsapp', 'telegram'] as const);

export type SiteUserAccountChannel = (typeof SITE_USER_ACCOUNT_CHANNELS)[number];

/**
 * A code with which a user of a pool links their own account on a channel. It
 * works once, on its channel alone, and until `expiresAt`. A new code for the
 * same user and channel replaces it.
 */
export interface SiteUserLinkCode {
  readonly channel: SiteUserAccountChannel;
  readonly code: string;
  /** Opens the channel on the phone with the code as a message that only has to be sent. */
  readonly url: string;
  /** ISO 8601, in UTC. */
  readonly expiresAt: string;
}

/** An account on WhatsApp or Telegram that belongs to a user of a pool. It shows neither a phone number nor the id of the account on its channel. */
export interface SiteUserAccount {
  /** Names the link, and nothing outside Walde. */
  readonly id: string;
  readonly channel: SiteUserAccountChannel;
  readonly linkedAt: string;
  /** When the user last wrote on this account, as far as Walde keeps it. The code was a message too, so it is never empty. */
  readonly lastMessageAt: string;
}

/** @throws WaldeValidationError */
export function checkSiteUserAccountChannel(channel: unknown): asserts channel is SiteUserAccountChannel {
  if (!SITE_USER_ACCOUNT_CHANNELS.some((each) => each === channel)) {
    throw new WaldeValidationError('linkedAccounts().createCode(): the channel is "whatsapp" or "telegram".', { channel });
  }
}

/** @throws WaldeValidationError */
export function checkSiteUserAccountId(id: unknown): asserts id is string {
  if (typeof id !== 'string' || id.trim() === '') {
    throw new WaldeValidationError('linkedAccounts().unlink(): the account needs its id, as list() answers it.');
  }
}
