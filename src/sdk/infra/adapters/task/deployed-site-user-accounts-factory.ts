import { siteUserAccountsNotAvailable } from '@/sdk/domain/entities/site-user-accounts-not-available';
import { isWaldeSiteUserAccountErrorReason, WaldeConfigurationError, WaldeSiteUserAccountError, WaldeSystemError } from '@/sdk/domain/errors';
import type { WaldeError } from '@/sdk/domain/errors';
import type { ISiteUserAccounts, ISiteUserAccountsFactory, SiteUserAccountsAddress } from '@/sdk/domain/ports/out/site-user-accounts';
import { HttpSiteUserAccounts } from '@/sdk/infra/adapters/site-user-accounts/http-site-user-accounts';

import { CallTime } from './call-time';
import type { DeployedTaskAccess } from './deployed-task-access';
import { TASK_CALL_LIMITS, type WaldeReply } from './post-to-walde';
import { TaskCalls } from './task-calls';

const PATH = '/v1/task/site-users/accounts';

const UNAUTHORIZED = 401;
const FORBIDDEN = 403;
const TOO_MANY_REQUESTS = 429;
const PAUSE_OF_THE_GATEWAY_SECONDS = 60;

/** The way of a deployed task to the linked accounts of the users of its site. The site comes from the token, so no request names it. */
export class DeployedSiteUserAccountsFactory implements ISiteUserAccountsFactory {
  constructor(private readonly access: Pick<DeployedTaskAccess, 'forCalls'>) {}

  create({ task, ...address }: SiteUserAccountsAddress & { readonly task: string }): ISiteUserAccounts {
    const dependencies = this.access.forCalls({ what: 'the linked accounts of a pool user', notHere: siteUserAccountsNotAvailable });
    return new HttpSiteUserAccounts(async (request) => {
      const time = new CallTime({ totalMs: TASK_CALL_LIMITS.operationMs, now: dependencies.now });
      return await new TaskCalls(dependencies, time).payloadOf({
        path: PATH,
        headers: { 'Walde-Task': task },
        body: request,
        // A second code replaces the first, but a link that has ended cannot end again.
        isRepeated: request.op !== 'unlink-account',
        isBusy: () => false,
        failureOf,
      });
    }, address);
  }
}

function failureOf(reply: WaldeReply): WaldeError {
  if (reply.kind === 'unanswered') {
    return new WaldeSystemError(`Walde did not confirm the call on the linked accounts: ${reply.why}. Whether it was done is unknown.`, undefined);
  }
  const { status, body } = reply;
  const details = { status };
  const { reason, message, retryAfterSeconds } = (typeof body.error === 'object' && body.error !== null ? body.error : {}) as Readonly<Record<string, unknown>>;
  if (typeof reason === 'string' && typeof message === 'string') {
    return isWaldeSiteUserAccountErrorReason(reason)
      ? new WaldeSiteUserAccountError(reason, message, { ...details, retryAfterSeconds })
      : new WaldeSystemError(message, undefined, { ...details, reason });
  }
  if (status === UNAUTHORIZED) {
    return new WaldeConfigurationError('This task could not be identified. Push the site again.', details);
  }
  if (status === FORBIDDEN && typeof body.message === 'string') {
    // The handler has the grant, or the call would not have left. The last push did not carry it.
    return new WaldeConfigurationError(body.message.replace(/^site-user-account\/[a-z-]+: /, ''), details);
  }
  if (status === TOO_MANY_REQUESTS) {
    // The gateway before the platform, which counts the calls of all sites together.
    return new WaldeSiteUserAccountError('rate-limited', 'Walde has too many calls on linked accounts at the moment.', { ...details, retryAfterSeconds: PAUSE_OF_THE_GATEWAY_SECONDS });
  }
  return new WaldeSystemError(`Walde answered ${status} to the call on the linked accounts.`, undefined, details);
}
