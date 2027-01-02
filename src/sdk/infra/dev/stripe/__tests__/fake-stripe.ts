/** Keys that no scanner takes for real ones. */
export const TEST_KEY = ['rk', 'test', '0123456789abcdefTEST'].join('_');
export const PUBLISHABLE_TEST_KEY = ['pk', 'test', '0123456789abcdefTEST'].join('_');
export const LIVE_KEY = ['sk', 'live', '0123456789abcdefLIVE'].join('_');

/** 2027-01-01T00:00:00Z, when a run starts. */
export const START = 1_798_761_600;

export interface AskedOfStripe {
  readonly method: string;
  readonly path: string;
  readonly query: URLSearchParams;
  readonly body: URLSearchParams;
  readonly headers: Readonly<Record<string, string>>;
}

interface Answer {
  readonly status: number;
  readonly body: unknown;
}

export const eventOf = (id: string, created: number, more: { readonly type?: string; readonly livemode?: boolean; readonly object?: object } = {}): object => ({
  id, object: 'event', type: more.type ?? 'checkout.session.completed', created, livemode: more.livemode ?? false,
  data: { object: more.object ?? { id: `cs_${id}`, object: 'checkout.session', metadata: { order: '42', walde_site: 'local-dev-site' }, customer_details: { email: 'ada@example.com' } } },
});

/** Stripe as `walde dev` asks it: the account, the list of events, and an echo for everything else. */
export class FakeStripe {
  readonly asked: AskedOfStripe[] = [];
  /** The newest first, as Stripe lists them. */
  events: object[] = [];
  account: Answer = { status: 200, body: { id: 'acct_1', object: 'account', business_profile: { name: ' Panificio Borvano ' } } };
  /** One is taken for each list of the events, before the list itself; null for no answer. */
  readonly eventAnswers: (Answer | null)[] = [];
  /** The second on Stripe's clock. */
  now = START;
  pageSize = 100;

  readonly fetchImpl: typeof fetch = async (input, init) => {
    const { method = 'GET', headers = {}, body = '' } = init ?? {};
    const { pathname, searchParams } = new URL(String(input));
    this.asked.push({ method, path: pathname, query: searchParams, body: new URLSearchParams(String(body)), headers: Object.fromEntries(new Headers(headers)) });
    const answer = this.answerTo(pathname, searchParams);
    if (answer === null) {
      throw new TypeError(`fetch failed with ${JSON.stringify(headers)}`);
    }
    return new Response(JSON.stringify(answer.body), { status: answer.status, headers: { date: new Date(this.now * 1_000).toUTCString(), 'request-id': 'req_1', 'set-cookie': 'a=b' } });
  };

  /** The lists of events that were asked for. */
  lists(): readonly URLSearchParams[] {
    return this.asked.filter(({ path }) => path === '/v1/events').map(({ query }) => query);
  }

  private answerTo(path: string, query: URLSearchParams): Answer | null {
    if (path === '/v1/account') {
      return this.account;
    } else if (path !== '/v1/events') {
      return { status: 200, body: { id: 'obj_1', object: 'customer' } };
    }
    const next = this.eventAnswers.shift();
    if (next !== undefined) {
      return next;
    }
    const listed = this.events.map((event) => event as { id: string; created: number }).filter(({ created }) => created >= Number(query.get('created[gte]')));
    const start = listed.findIndex(({ id }) => id === query.get('starting_after')) + 1;
    return { status: 200, body: { object: 'list', data: listed.slice(start, start + this.pageSize), has_more: listed.length > start + this.pageSize } };
  }
}
