import type { SiteUserAccountChannel } from '@/sdk/domain/entities/site-user-account';
import { mintUlid } from '@/sdk/infra/ulid';

import { escapeHtml } from './escape-html';
import { LocalLinkedAccountsStore } from './local-linked-accounts-store';
import { hashOfLinkCode, isUsable, type LocalSiteUserAccountsFactoryDependencies } from './local-site-user-accounts';
import type { LocalUserPoolStore } from './local-user-pool-store';

const CHANNEL_NAMES: Readonly<Record<SiteUserAccountChannel, string>> = { telegram: 'Telegram', whatsapp: 'WhatsApp' };

const OK = 200;
const CONFLICT = 409;
const GONE = 410;

export interface OpenedLinkPage {
  readonly status: number;
  readonly html: string;
}

/**
 * The page behind the address of a local link code. It stands for the phone:
 * to open it is to send the code, and it shows what the user would read there.
 */
export class LocalLinkPage {
  constructor(private readonly dependencies: Omit<LocalSiteUserAccountsFactoryDependencies, 'port'>) {}

  async open(code: string): Promise<OpenedLinkPage> {
    const codeSha256 = hashOfLinkCode(code);
    for (const users of this.dependencies.pools()) {
      const answer = await this.redeemIn(users, codeSha256);
      if (answer !== null) {
        return answer;
      }
    }
    return page(GONE, 'This code is not valid any more. Ask for a new one where you got it.');
  }

  /** Null when no user of the pool has this code now. */
  private async redeemIn(users: LocalUserPoolStore, codeSha256: string): Promise<OpenedLinkPage | null> {
    const now = this.dependencies.now();
    const links = new LocalLinkedAccountsStore(users.poolDirectory);
    const linked = await links.withCode(codeSha256);
    const code = linked?.codes.find((open) => open.codeSha256 === codeSha256);
    if (linked === null || code === undefined || Date.parse(code.expiresAt) <= now.getTime()) {
      return null;
    }
    const user = await users.findBySub(linked.userId);
    if (user.isNone()) {
      return null;
    }
    const businessName = await this.dependencies.businessName(users.definition.name);
    if (!isUsable(user.value) || businessName === null) {
      return page(CONFLICT, 'This link does not work at the moment. Ask where you got it.');
    }
    const { channel } = code;
    const linkedAt = now.toISOString();
    const account = { id: mintUlid(() => now.getTime()), channel, linkedAt, lastMessageAt: linkedAt };
    await links.save({
      ...linked,
      codes: linked.codes.filter((open) => open !== code),
      accounts: [...linked.accounts.filter((earlier) => earlier.channel !== channel), account],
    });
    const { name = '', email = '' } = user.value.attributes;
    return page(OK, `This ${CHANNEL_NAMES[channel]} account now belongs to ${name === '' ? email : name} at ${businessName}.`);
  }
}

function page(status: number, sentence: string): OpenedLinkPage {
  return {
    status,
    html: `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>Simulated phone · walde dev</title>
  <style>
    body { font-family: system-ui, sans-serif; background: #f4f4f5; margin: 0; padding: 48px 16px; color: #18181b; }
    main { max-width: 420px; margin: 0 auto; background: #fff; border-radius: 12px; padding: 32px; box-shadow: 0 1px 3px rgba(0,0,0,.12); }
    h1 { font-size: 20px; margin: 0 0 8px; }
    p { font-size: 14px; line-height: 1.5; color: #52525b; }
    .message { background: #f4f4f5; border-radius: 12px; padding: 12px 16px; color: #18181b; }
  </style>
</head>
<body>
  <main>
    <h1>Simulated phone</h1>
    <p>This page stands for a phone that sends the code, and no message leaves <code>walde dev</code>. Walde answers there:</p>
    <p class="message">${escapeHtml(sentence)}</p>
  </main>
</body>
</html>
`,
  };
}
