import { classifyStripeRequest } from '@/sdk/domain/entities/stripe/classify-stripe-request';
import { markStripeRequest } from '@/sdk/domain/entities/stripe/mark-stripe-request';
import { type StripeAnswer, type StripeRefusal, stripeAnswerOfRefusal } from '@/sdk/domain/entities/stripe/stripe-answer';
import type { StripeRequest } from '@/sdk/domain/entities/stripe/stripe-request';
import type { WaldeStripeEvent } from '@/sdk/domain/entities/stripe-events';
import type { WaldeStripeEventType } from '@/sdk/domain/entities/walde-cloud-event';
import { WaldeStripeError, WaldeSystemError } from '@/sdk/domain/errors';
import type { IStripeGateway, IStripeGatewayFactory, WaldeStripeAccountDetails } from '@/sdk/domain/ports/out/stripe-gateway';

import { LocalStripeEvents, messageIn } from './local-stripe-events';
import { type LocalStripeKeys, STRIPE_PUBLISHABLE_KEY, STRIPE_SECRET_KEY } from './local-stripe-keys';
import { recordInJson, recordOf } from './read-stripe-json';
import { StripeTestApi, type StripeTestApiDependencies } from './stripe-test-api';

const OK = 200;
const KEY_REFUSED = 401;

export interface LocalStripeDependencies extends Pick<StripeTestApiDependencies, 'address' | 'fetchImpl'> {
  readonly keys: LocalStripeKeys;
  /** The file of the keys, as the developer reads it. */
  readonly keysFile: string;
  readonly siteId: string;
  readonly nowMs: () => number;
  readonly print: (line: string) => void;
  readonly pause: (ms: number, signal: AbortSignal) => Promise<void>;
}

/** The tasks of the project that wait for events of Stripe. */
export interface LocalStripeReceivers {
  readonly tasks: number;
  readonly types: readonly WaldeStripeEventType[];
  readonly deliver: (event: WaldeStripeEvent) => Promise<void>;
}

/** What Stripe says of the account behind the key. */
type AccountReading =
  | { readonly kind: 'account'; readonly id: string; readonly name: string; readonly answeredAt: string }
  | { readonly kind: 'refused'; readonly status: number; readonly why: string }
  | { readonly kind: 'no-answer' };

/**
 * Stripe under `walde dev`: the test mode of the account whose keys the
 * developer put into the file, called from this machine. The platform has no
 * part in it. The rules are its rules, so a request that it would refuse is
 * refused here first.
 */
export class LocalStripe implements IStripeGatewayFactory, IStripeGateway {
  /** Null without a secret key. */
  private readonly api: StripeTestApi | null;
  private events: LocalStripeEvents | null = null;

  constructor(private readonly dependencies: LocalStripeDependencies) {
    const { address, fetchImpl, keys: { secretKey } } = dependencies;
    this.api = secretKey === '' ? null : new StripeTestApi({ secretKey, address, fetchImpl });
  }

  create(): IStripeGateway {
    return this;
  }

  async send(request: StripeRequest): Promise<StripeAnswer> {
    if (this.api === null) {
      return stripeAnswerOfRefusal(this.noAccount());
    }
    const wanted = classifyStripeRequest(request);
    if (wanted.kind === 'refused') {
      return stripeAnswerOfRefusal(wanted);
    }
    const answer = await this.api.send({ ...request, body: markStripeRequest({ template: wanted.template, body: request.body, siteId: this.dependencies.siteId }) });
    if (answer === null) {
      return stripeAnswerOfRefusal({ code: 'walde_no_answer', message: 'Stripe did not answer. Whether it did what was asked is unknown.' });
    }
    return answer.status === KEY_REFUSED ? stripeAnswerOfRefusal(this.keyRefused()) : answer;
  }

  async account(): Promise<WaldeStripeAccountDetails> {
    const { keys: { publishableKey }, keysFile } = this.dependencies;
    if (this.api === null) {
      throw new WaldeStripeError('no-account', this.noAccount().message);
    }
    if (publishableKey === '') {
      throw new WaldeStripeError('no-account', `walde dev does not know the publishable key. Add ${STRIPE_PUBLISHABLE_KEY}=pk_test_... to ${keysFile} and start walde dev again.`);
    }
    const reading = await this.readAccount(this.api);
    if (reading.kind === 'account') {
      return { accountId: reading.id, mode: 'test', publishableKey };
    } else if (reading.kind === 'refused') {
      throw reading.status === KEY_REFUSED
        ? new WaldeStripeError('not-active', this.keyRefused().message)
        : new WaldeSystemError(`Stripe did not name the account of ${STRIPE_SECRET_KEY}: ${reading.why}`, undefined);
    } else {
      throw new WaldeSystemError('Stripe did not answer.', undefined);
    }
  }

  /**
   * Says which account is used, and follows its events when a task waits for
   * one. It ends with the run, and rejects for nothing that Stripe answers.
   *
   * @param startedAtMs from when on an event is new
   */
  async start({ receivers: { tasks, types, deliver }, startedAtMs }: { readonly receivers: LocalStripeReceivers; readonly startedAtMs: number }): Promise<void> {
    const { nowMs, pause, print, siteId } = this.dependencies;
    if (this.api === null) {
      return;
    }
    // Before the first wait, so that a stop during it finds what it has to end.
    const events = new LocalStripeEvents({ api: this.api, types, siteId, deliver, print, pause });
    this.events = events;
    const reading = await this.readAccount(this.api);
    if (reading.kind === 'refused' && reading.status === KEY_REFUSED) {
      print(this.keyRefused().message);
      return;
    }
    const heard = tasks === 0 ? 'no task receives its events' : `${tasks} ${tasks === 1 ? 'task receives' : 'tasks receive'} its events`;
    print(`Stripe: test account${reading.kind === 'account' ? ` ${reading.name}` : ''}, ${heard}`);
    if (types.length > 0) {
      // The clock of this machine can be wrong, and Stripe dates its events by its own.
      const stripeNowMs = reading.kind === 'account' ? Date.parse(reading.answeredAt) : Number.NaN;
      const aheadMs = Number.isNaN(stripeNowMs) ? 0 : nowMs() - stripeNowMs;
      await events.follow(Math.floor((startedAtMs - aheadMs) / 1_000));
    }
  }

  stop(): void {
    this.events?.stop();
  }

  private async readAccount(api: StripeTestApi): Promise<AccountReading> {
    const answer = await api.read({ path: '/v1/account', query: '' });
    if (answer === null) {
      return { kind: 'no-answer' };
    }
    const { id, business_profile: profile, settings } = recordInJson(answer.body);
    if (answer.status !== OK || typeof id !== 'string') {
      return { kind: 'refused', status: answer.status, why: messageIn(answer) };
    }
    const names = [recordOf(profile).name, recordOf(recordOf(settings).dashboard).display_name];
    const name = names.find((candidate): candidate is string => typeof candidate === 'string' && candidate.trim() !== '');
    return { kind: 'account', id, name: name === undefined ? id : name.trim(), answeredAt: answer.headers.date ?? '' };
  }

  private noAccount(): StripeRefusal {
    return {
      code: 'walde_no_account',
      message: `walde dev has no Stripe account. Put the keys of one in test mode into ${this.dependencies.keysFile}, as ${STRIPE_SECRET_KEY}=rk_test_... and ${STRIPE_PUBLISHABLE_KEY}=pk_test_..., and start walde dev again.`,
    };
  }

  private keyRefused(): StripeRefusal {
    return { code: 'walde_not_active', message: `Stripe does not take the ${STRIPE_SECRET_KEY} of ${this.dependencies.keysFile}. Put another test key there and start walde dev again.` };
  }
}
