import { createHash, createHmac } from 'crypto';
import { beforeEach, describe, expect, it } from 'vitest';

import { feedChannelPath } from '@/sdk/domain/entities/feed-address';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { FeedPublication } from '@/sdk/domain/ports/out/feed-publisher';
import { AppSyncFeedPublisherFactory } from '@/sdk/infra/adapters/feeds/appsync-feed-publisher-factory';
import { SigV4FeedRequestSigner, loadSigV4Modules } from '@/sdk/infra/adapters/feeds/feed-request-signer';

const HOST = 'abc123.appsync-api.eu-central-1.amazonaws.com';
const START = 1_990_000 * 900_000 + 5_000;
const publication: FeedPublication = {
  feed: 'order-status',
  params: { orderId: 'o-42' },
  envelope: { v: 1, id: '3f0c9d1e-6a0b-4a57-9a35-0f6f7f0d2b11', publishedAt: '2026-12-22T10:15:30.123Z', message: { status: 'shipped' } },
};

type Answer = { readonly status: number; readonly body: string } | Error;
const accepted: Answer = { status: 200, body: '{"failed":[],"successful":[{"identifier":"x","index":0}]}' };

let answers: Answer[];
let requests: { url: string; init: RequestInit }[];
let sleeps: number[];
let warnings: { message: string; fields: unknown }[];
let clock: number;
let environment: Record<string, string>;

const logger = {
  debug: () => undefined,
  info: () => undefined,
  warn: (message: string, fields: unknown) => { warnings.push({ message, fields }); },
  error: () => undefined,
} as unknown as ITaskLogger;

function publish() {
  const readEnvironment = (name: string): string | undefined => environment[name];
  return new AppSyncFeedPublisherFactory({
    readEnvironment,
    signer: new SigV4FeedRequestSigner({ readEnvironment, loadModules: loadSigV4Modules }),
    fetch: async (input, init) => {
      requests.push({ url: String(input), init: init as RequestInit });
      const answer = answers.shift() as Answer;
      if (answer instanceof Error) {
        throw answer;
      }
      return new Response(answer.body, { status: answer.status });
    },
    now: () => new Date(clock),
    random: () => 0.5,
    sleep: async (ms) => { sleeps.push(ms); clock += 1_000; },
  }).publisher(logger).publish(publication);
}

const channelOf = (index: number): string => (JSON.parse(String(requests[index].init.body)) as { channel: string }).channel;

beforeEach(() => {
  answers = [];
  requests = [];
  sleeps = [];
  warnings = [];
  clock = START;
  environment = { WALDE_FEEDS_HOST: HOST, AWS_REGION: 'eu-central-1', AWS_ACCESS_KEY_ID: 'AKIDEXAMPLE', AWS_SECRET_ACCESS_KEY: 'secret', AWS_SESSION_TOKEN: 'session' };
});

describe('AppSyncFeedPublisher', () => {
  it('posts one event to the current path of the stream', async () => {
    answers = [accepted];
    expect((await publish()).isOk()).toBe(true);
    expect(requests).toHaveLength(1);
    expect(requests[0].url).toBe(`https://${HOST}/event`);
    expect(requests[0].init.method).toBe('POST');
    expect(JSON.parse(String(requests[0].init.body))).toEqual({
      channel: feedChannelPath({ feed: 'order-status', generation: 1_990_000, params: { orderId: 'o-42' } }),
      events: [JSON.stringify(publication.envelope)],
    });
    expect(warnings).toEqual([]);
  });

  it('signs the request with SigV4 for appsync, over the host, the body and the session', async () => {
    answers = [accepted];
    await publish();
    const headers = requests[0].init.headers as Record<string, string>;
    expect(headers.host).toBeUndefined();
    expect(headers['x-amz-security-token']).toBe('session');
    const match = /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/(\d{8})\/eu-central-1\/appsync\/aws4_request, SignedHeaders=([^,]+), Signature=([0-9a-f]{64})$/.exec(headers.authorization);
    expect(match).not.toBeNull();
    const [, date, signedHeaders, signature] = match as RegExpExecArray;
    expect(signedHeaders.split(';')).toContain('host');
    const sha = (text: string): string => createHash('sha256').update(text).digest('hex');
    const all: Record<string, string> = { ...headers, host: HOST };
    const canonical = ['POST', '/event', '', ...signedHeaders.split(';').map((name) => `${name}:${all[name]}`), '', signedHeaders, sha(String(requests[0].init.body))].join('\n');
    const toSign = ['AWS4-HMAC-SHA256', headers['x-amz-date'], `${date}/eu-central-1/appsync/aws4_request`, sha(canonical)].join('\n');
    const key = [date, 'eu-central-1', 'appsync', 'aws4_request'].reduce<Buffer | string>((secret, part) => createHmac('sha256', secret).update(part).digest(), 'AWS4secret');
    expect(signature).toBe(createHmac('sha256', key).update(toSign).digest('hex'));
  });

  it.each([
    ['a network failure', new Error('socket hang up')],
    ['a feed AppSync does not serve yet', { status: 401, body: '{}' }],
    ['a site AppSync does not serve yet', { status: 404, body: '{}' }],
    ['a throttle', { status: 429, body: '{}' }],
    ['a failure of AppSync', { status: 503, body: '{}' }],
  ])('tries again after %s and keeps the message id', async (_case, answer) => {
    answers = [answer, answer, accepted];
    expect((await publish()).isOk()).toBe(true);
    expect(sleeps).toEqual([50, 150]);
    const events = requests.map((request) => (JSON.parse(String(request.init.body)) as { events: string[] }).events[0]);
    expect(new Set(events).size).toBe(1);
    expect(warnings).toEqual([]);
  });

  it.each([401, 404])('waits longer for a feed that is not served yet, and gives up on a %i after five attempts', async (status) => {
    const notServed = { status, body: '{}' };
    answers = [notServed, notServed, notServed, notServed, accepted];
    expect((await publish()).isOk()).toBe(true);
    expect(sleeps).toEqual([50, 150, 500, 1_000]);

    answers = [notServed, notServed, notServed, notServed, notServed];
    requests = [];
    expect((await publish()).unwrapErr()).toMatchObject({ reason: 'unavailable' });
    expect(requests).toHaveLength(5);
  });

  it('gives another failure no more attempts because an earlier one was a feed not served yet', async () => {
    const notServed = { status: 401, body: '{}' };
    answers = [notServed, notServed, notServed, { status: 503, body: '' }];
    expect((await publish()).unwrapErr()).toMatchObject({ reason: 'unavailable' });
    expect(requests).toHaveLength(4);
  });

  it('computes the path again for each attempt, across the end of a generation', async () => {
    clock = 1_990_001 * 900_000 - 500;
    answers = [{ status: 503, body: '' }, accepted];
    await publish();
    expect(channelOf(0)).toContain('/1990000/');
    expect(channelOf(1)).toContain('/1990001/');
  });

  it.each([
    ['throttled', { status: 429, body: '' }, 3],
    ['unavailable', { status: 500, body: '' }, 3],
    ['unavailable', new Error('network'), 3],
    ['unavailable', { status: 401, body: '' }, 5],
    ['unavailable', { status: 404, body: '' }, 5],
    ['unavailable', { status: 400, body: '' }, 1],
    ['refused', { status: 403, body: '' }, 1],
    ['refused', { status: 200, body: '{"failed":[{"index":0,"code":"EventTooLargeException","message":"Transformed event is larger than 240KB"}],"successful":[]}' }, 1],
  ] as const)('answers %s for %j after %i attempts, and logs it without the message', async (reason, answer, attempts) => {
    answers = Array.from({ length: 5 }, () => answer);
    const error = (await publish()).unwrapErr();
    expect(error.reason).toBe(reason);
    expect(requests).toHaveLength(attempts);
    expect(warnings).toEqual([{ message: 'feed.publish.failed', fields: { feed: 'order-status', reason, attempts, messageId: publication.envelope.id, status: answer instanceof Error ? null : answer.status } }]);
  });

  it('says of a 403 that AWS does not let the task publish, and that a new right can take a while', async () => {
    answers = [{ status: 403, body: '' }];
    expect((await publish()).unwrapErr().message).toBe(
      'The message to the feed "order-status" was not accepted after 1 attempt: AWS does not let this task publish to the feed (HTTP 403). A right that a push has just added can take a few minutes to work.',
    );
  });

  it('names what AppSync refused about a message it answered 200 for', async () => {
    answers = [{ status: 200, body: '{"failed":[{"index":0,"code":"EventTooLargeException","message":"too large"}],"successful":[]}' }];
    expect((await publish()).unwrapErr().message).toBe('The message to the feed "order-status" was not accepted after 1 attempt: EventTooLargeException: too large.');
  });

  it('answers unavailable without a request when the site has no host for feeds', async () => {
    delete environment.WALDE_FEEDS_HOST;
    const error = (await publish()).unwrapErr();
    expect(error).toMatchObject({ reason: 'unavailable' });
    expect(error.message).toContain('WALDE_FEEDS_HOST is not set');
    expect(requests).toEqual([]);
    expect(warnings).toEqual([expect.objectContaining({ fields: expect.objectContaining({ status: null }) })]);
  });
});
