import { WaldeError } from './walde-error';

/** What a project's first deploy found already pushed: the site's page or its cloud code. */
export type WaldeKeptContent = 'ui' | 'cloud-code';

/**
 * A project's first deploy published nothing over what the site already
 * holds. Nothing failed: the newer content stays, which is what the caller
 * asked for by naming the deploy a first one.
 */
export class WaldeNewerContentKeptError extends WaldeError {
  constructor(public readonly kept: WaldeKeptContent) {
    super(
      kept === 'ui'
        ? 'The site no longer shows its placeholder page, so its page was kept.'
        : 'Cloud code was already pushed to the site, so it was kept.',
      { kept },
    );
    this.name = 'WaldeNewerContentKeptError';
  }
}
