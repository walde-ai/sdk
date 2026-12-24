import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import { WaldeFeed, type WaldeFeedClass } from '@/sdk/domain/entities/feed';
import { FeedDefinitionReader } from '@/sdk/domain/entities/feed-definition-reader';
import { WaldeStore } from '@/sdk/domain/entities/store';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

class CustomersUserPool extends WaldeUserPool {}
class OrdersStore extends WaldeStore {}

class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = z.object({ text: z.string() });
  readonly auth = WaldeAuth.public();
}

class OrderStatus extends WaldeFeed {
  readonly params = z.object({ orderId: z.string() });
  readonly message = z.object({ status: z.string() });
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly permissions = [OrdersStore.grant().read()];
  async authorize(): Promise<boolean> {
    return true;
  }
}

const reader = new FeedDefinitionReader();
const file = (name: string): string => `/work/project/dev/cloud/src/feeds/${name}.ts`;

/** A feed class named `name` with these members, as a file that never saw the type checker may hold. */
function feedNamed(name: string, members: Record<string, unknown>): WaldeFeedClass {
  const Base = WaldeFeed as unknown as new () => object;
  const holder = {
    [name]: class extends Base {
      constructor() {
        super();
        Object.assign(this, members);
      }
    },
  };
  return holder[name] as unknown as WaldeFeedClass;
}

const valid = { params: z.object({ orderId: z.string() }), message: z.object({}), auth: WaldeAuth.pool(CustomersUserPool), authorize: WaldeFeed.ANY_PARAMS };
const readMembers = (members: Record<string, unknown>) => reader.fromModule({ OrderStatus: feedNamed('OrderStatus', { ...valid, ...members }) }, file('order-status'));

function messageOf(work: () => unknown): string {
  try {
    work();
  } catch (error) {
    expect(error).toBeInstanceOf(WaldeConfigurationError);
    return (error as Error).message;
  }
  throw new Error('expected a refusal');
}

describe('FeedDefinitionReader.fromModule', () => {
  it('reads a public feed without parameters', () => {
    const definition = reader.fromModule({ Announcements, LIMIT: 3 }, file('announcements'));
    expect(definition).toMatchObject({ name: 'announcements', parameters: false, check: 'none' });
    expect(definition.feedClass).toBe(Announcements);
  });

  it('reads a private feed with parameters and a method', () => {
    expect(reader.fromModule({ OrderStatus }, file('order-status'))).toMatchObject({ name: 'order-status', parameters: true, check: 'method' });
  });

  it('reads the constant, also from a second copy of the SDK', () => {
    expect(readMembers({}).check).toBe('any-params');
    const foreign = Object.assign(async () => true, { [Symbol.for('walde.feed.any-params')]: true });
    expect(readMembers({ authorize: foreign }).check).toBe('any-params');
  });

  it('refuses a private feed with parameters that declares no authorize', () => {
    const members = { params: valid.params, message: valid.message, auth: valid.auth };
    expect(messageOf(() => reader.fromModule({ OrderStatus: feedNamed('OrderStatus', members) }, file('order-status')))).toBe(
      'dev/cloud/src/feeds/order-status.ts: feed "order-status" is private and has parameters, so it must say who may use which. Define authorize({ user, params }), or declare "readonly authorize = WaldeFeed.ANY_PARAMS" when every caller its auth rule admits may use any.',
    );
  });

  it.each([
    ['public with parameters', { auth: WaldeAuth.public(), params: valid.params }],
    ['private without parameters', { auth: valid.auth, params: WaldeInput.none() }],
  ])('lets a feed that is %s leave authorize out', (_case, members) => {
    const feed = feedNamed('OrderStatus', { message: valid.message, ...members });
    expect(reader.fromModule({ OrderStatus: feed }, file('order-status')).check).toBe('none');
  });

  it('refuses a feed without a rule', () => {
    expect(messageOf(() => readMembers({ auth: undefined }))).toBe(
      'dev/cloud/src/feeds/order-status.ts: feed "order-status" declares no auth rule. Add "readonly auth", for example WaldeAuth.public().',
    );
    expect(messageOf(() => readMembers({ auth: { kind: 'public' } }))).toContain('must be a rule built with WaldeAuth');
  });

  it.each([
    ['a string schema', z.string()],
    ['a schema of an array', z.array(z.string())],
    ['a schema that accepts everything', WaldeInput.unknown()],
    ['an optional object', z.object({ a: z.string().optional() }).optional()],
    ['no schema', { orderId: 'string' }],
    ['nothing', undefined],
  ])('refuses params that are %s', (_case, params) => {
    expect(messageOf(() => readMembers({ params }))).toBe(
      'dev/cloud/src/feeds/order-status.ts: "params" of feed "order-status" must be an object schema, or WaldeInput.none() for a feed without parameters.',
    );
  });

  it.each([
    ['every key is optional', z.object({ a: z.string().optional() })],
    ['a refine speaks about the whole', z.object({ a: z.string().optional() }).refine((value) => value.a !== undefined)],
    ['a union tells objects apart', z.discriminatedUnion('kind', [z.object({ kind: z.literal('a') }), z.object({ kind: z.literal('b') })])],
  ])('reads parameters when %s', (_case, params) => {
    expect(readMembers({ params }).parameters).toBe(true);
  });

  it('refuses a message that is no schema', () => {
    expect(messageOf(() => readMembers({ message: {} }))).toContain('"message" of feed "order-status" must be a schema of a JSON object.');
  });

  it('refuses a feed grant in permissions', () => {
    expect(messageOf(() => readMembers({ permissions: [OrdersStore.grant().read(), Announcements.grant().publish()] }))).toBe(
      'dev/cloud/src/feeds/order-status.ts: feed "order-status" grants itself access to feed "announcements". A feed cannot publish; publish from a task.',
    );
  });

  it.each(['a'.repeat(51), 'Order', '-order', 'order-', 'order_status', ''])('refuses the name %j', (name) => {
    expect(messageOf(() => reader.fromModule({ OrderStatus }, file(name)))).toBe(`dev/cloud/src/feeds/${name}.ts: a feed name has 1 to 50 lowercase letters, digits or inner dashes.`);
  });

  it('accepts a name of 50 characters', () => {
    const name = 'a'.repeat(50);
    const className = `A${'a'.repeat(49)}`;
    expect(reader.fromModule({ [className]: feedNamed(className, valid) }, file(name)).name).toBe(name);
  });

  it('refuses a name its class name does not lead back to', () => {
    expect(messageOf(() => reader.fromModule({}, file('order-2')))).toContain('cannot be read back from its class name "Order2"');
  });

  it('refuses a default export, no class, two classes, and another class name', () => {
    expect(messageOf(() => reader.fromModule({ default: OrderStatus }, file('order-status')))).toContain('never as the default export');
    expect(messageOf(() => reader.fromModule({}, file('order-status')))).toContain('it exports none');
    expect(messageOf(() => reader.fromModule({ OrderStatus, Announcements }, file('order-status')))).toContain('it exports 2 (OrderStatus, Announcements)');
    expect(messageOf(() => reader.fromModule({ Announcements }, file('order-status')))).toContain('must be named "OrderStatus"; found "Announcements"');
  });
});

describe('FeedDefinitionReader.fromClass', () => {
  it('names the feed by its class', () => {
    expect(reader.fromClass(OrderStatus).name).toBe('order-status');
  });

  it('refuses what is no feed class', () => {
    expect(messageOf(() => reader.fromClass(WaldeFeed))).toContain('requires a feed class');
    expect(messageOf(() => reader.fromClass('order-status'))).toContain('Received string');
  });
});

describe('FeedDefinition', () => {
  const orders = reader.fromClass(OrderStatus);
  const announcements = reader.fromClass(Announcements);

  it('answers the parameters it was given', () => {
    expect(orders.readParams({ orderId: 'o-42' }).unwrap()).toEqual({ orderId: 'o-42' });
    expect(announcements.readParams(undefined).unwrap()).toEqual({});
    expect(announcements.readParams({}).unwrap()).toEqual({});
  });

  it.each([
    ['a value the schema refuses', orders, { orderId: 42 }, 'orderId ('],
    ['a parameter the schema drops', orders, { orderId: 'o', extra: 1 }, 'the schema changes them'],
    ['no parameters', orders, undefined, 'are undefined, not an object'],
    ['parameters it does not take', announcements, { a: 1 }, 'it takes no parameters'],
  ])('refuses %s', (_case, definition, params, detail) => {
    const refused = definition.readParams(params).unwrapErr();
    expect(refused.reason).toBe('params-invalid');
    expect(refused.message).toContain(detail);
  });

  it('refuses a default and a transform, which would name another stream than the page did', () => {
    const withDefault = readMembers({ params: z.object({ a: z.string(), b: z.string().default('x') }) });
    expect(withDefault.readParams({ a: '1' }).unwrapErr().message).toContain('the schema changes them');
    expect(withDefault.readParams({ a: '1', b: 'x' }).isOk()).toBe(true);
    const lowered = readMembers({ params: z.object({ a: z.string().transform((text) => text.toLowerCase()) }) });
    expect(lowered.readParams({ a: 'A' }).isErr()).toBe(true);
  });

  it('sends what the message schema answers, as a page receives it', () => {
    const feed = readMembers({ message: z.object({ at: z.string().transform((text) => new Date(text)), note: z.string().optional() }) });
    expect(feed.readMessage({ at: '2026-12-22T00:00:00Z', dropped: 1 }).unwrap().value).toEqual({ at: '2026-12-22T00:00:00.000Z' });
  });

  it('refuses a message that breaks its schema or is no JSON object', () => {
    expect(orders.readMessage({ status: 1 }).unwrapErr()).toMatchObject({ reason: 'message-invalid' });
    expect(readMembers({ message: z.string() }).readMessage('x').unwrapErr().message).toContain('a message is a JSON object');
    expect(readMembers({ message: z.object({ n: z.bigint() }) }).readMessage({ n: 1n }).unwrapErr().message).toContain('cannot be written as JSON');
    expect(readMembers({ message: z.date() }).readMessage(new Date()).unwrapErr().reason).toBe('message-invalid');
  });

  it('refuses a schema that throws instead of letting the publisher throw', () => {
    const asynchronous = readMembers({ message: z.object({ a: z.string().refine(async () => true) }) });
    expect(asynchronous.readMessage({ a: 'x' }).unwrapErr().reason).toBe('message-invalid');
  });

  it('accepts exactly 65,536 bytes of UTF-8 and not one more', () => {
    const overhead = '{"status":""}'.length;
    expect(orders.readMessage({ status: 'x'.repeat(65_536 - overhead) }).isOk()).toBe(true);
    const over = orders.readMessage({ status: 'x'.repeat(65_537 - overhead) }).unwrapErr();
    expect(over.reason).toBe('message-too-large');
    expect(over.message).toContain('65537 bytes');
    expect(orders.readMessage({ status: 'è'.repeat(33_000) }).unwrapErr().reason).toBe('message-too-large');
  });
});
