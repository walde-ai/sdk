/**
 * Compile-time pins for `walde.feed('<name>')` (spec
 * issues/2026-12-22-walde-reactivity/spec-02-feed-subscriptions.md): the
 * generated registry names the feeds, and an undeclared name, a missing or
 * unknown parameter, and a field the message does not have do not compile.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import type { WaldeFeedError } from '@/sdk/domain/errors';
import { MakeWalde } from '@/sdk/make-walde';

import { WaldeAuth } from '../auth-rule';
import { WaldeFeed } from '../feed';
import type { WaldeFeedMessageInfo, WaldeFeedState, WaldeFeedSubscription, WaldeFeedSync } from '../feed-subscription';
import type { WaldeFeedMessage, WaldeFeedName, WaldeFeedParams } from '../feeds-registry';
import { WaldeInput } from '../task-input';
import { WaldeUserPool } from '../user-pool';

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
function pin<_T extends true>(): void {}

class CustomersUserPool extends WaldeUserPool {}

class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = z.object({ text: z.string() });
  readonly auth = WaldeAuth.public();
}

class OrderStatus extends WaldeFeed {
  readonly params = z.object({ orderId: z.string() });
  readonly message = z.object({ status: z.enum(['paid', 'shipped']), note: z.string().optional() });
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly authorize = WaldeFeed.ANY_PARAMS;
}

declare module '../feeds-registry' {
  interface WaldeFeedsRegistry {
    feeds: {
      'announcements': typeof Announcements;
      'order-status': typeof OrderStatus;
    };
  }
}

pin<Equals<WaldeFeedName, 'announcements' | 'order-status'>>();
pin<Equals<WaldeFeedParams<'order-status'>, { orderId: string }>>();
pin<Equals<WaldeFeedParams<'announcements'>, undefined>>();
pin<Equals<WaldeFeedMessage<'order-status'>, { status: 'paid' | 'shipped'; note?: string | undefined }>>();

function frontend(orderId: string): void {
  const walde = MakeWalde({ url: 'https://example.com' });

  // 1. The declared shape compiles, and each listener receives its type.
  const subscription: WaldeFeedSubscription = walde
    .feed('order-status', { orderId })
    .onSync((sync) => { pin<Equals<typeof sync, WaldeFeedSync>>(); })
    .onState((state) => { pin<Equals<typeof state, WaldeFeedState>>(); })
    .onError((error) => { pin<Equals<typeof error, WaldeFeedError>>(); })
    .subscribe((message, info) => {
      pin<Equals<typeof message.status, 'paid' | 'shipped'>>();
      pin<Equals<typeof info, WaldeFeedMessageInfo>>();
      // @ts-expect-error -- the message has no such field.
      void message.state;
    });
  subscription.unsubscribe();
  walde.feed('announcements').subscribe((message) => { void message.text.toUpperCase(); });

  // 2. A name the project does not declare.
  // @ts-expect-error -- the registry names no such feed.
  void walde.feed('order-statuz', { orderId });

  // 3. Parameters.
  // @ts-expect-error -- the feed has parameters.
  void walde.feed('order-status');
  // @ts-expect-error -- orderId is missing.
  void walde.feed('order-status', {});
  // @ts-expect-error -- the feed declares no such parameter.
  void walde.feed('order-status', { orderId, region: 'eu' });
  // @ts-expect-error -- the parameter is a string.
  void walde.feed('order-status', { orderId: 5 });
  // @ts-expect-error -- the feed takes no parameters.
  void walde.feed('announcements', { orderId });

  // 4. A page listens; only a handler publishes.
  // @ts-expect-error -- a page cannot publish.
  void walde.feed('announcements').publish;
}

void frontend;
