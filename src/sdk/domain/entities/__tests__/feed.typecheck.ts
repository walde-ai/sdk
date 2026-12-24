/**
 * Compile-time pins for feeds (spec
 * issues/2026-12-22-walde-reactivity/spec-01-feeds-platform.md): the
 * subscriber `authorize` receives, and `this.cloud().feed(...)`, which does
 * not compile without the grant or with a wrong parameter or message.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import type { Option, Result } from '@/std';
import type { WaldeFeedMessageError, WaldeFeedPublishError } from '@/sdk/domain/errors';

import { WaldeApi } from '../api';
import { WaldeAuth } from '../auth-rule';
import type { WaldeUser } from '../auth/walde-user';
import { WaldeFeed, type WaldeFeedClass, type WaldeFeedReceipt, type WaldeFeedSubscriber } from '../feed';
import { WaldeStore } from '../store';
import { WaldeInput } from '../task-input';
import { WaldeUserGroup } from '../user-group';
import { WaldeUserPool } from '../user-pool';

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends (<T>() => T extends B ? 1 : 2) ? true : false;
function pin<_T extends true>(): void {}

class CustomersUserPool extends WaldeUserPool {
  static readonly groups = { vip: WaldeUserGroup.group() };
}

class OrdersStore extends WaldeStore {}

class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  readonly message = z.object({ text: z.string() });
  readonly auth = WaldeAuth.public();
}

class OrderStatus extends WaldeFeed {
  readonly params = z.object({ orderId: z.string() });
  readonly message = z.object({ status: z.enum(['paid', 'shipped']) });
  readonly auth = WaldeAuth.pool(CustomersUserPool);
  readonly permissions = [OrdersStore.grant().read()];

  // 1. authorize receives the verified user and the schema's parameters.
  async authorize({ user, params }: WaldeFeedSubscriber<this>): Promise<boolean> {
    const id: string = user.id;
    const orderId: string = params.orderId;
    const found = await this.cloud().store(OrdersStore).get({ orderId }).resolve();
    // @ts-expect-error -- the parameter is not declared.
    void params.customerId;
    // @ts-expect-error -- the feed grants read alone.
    void this.cloud().store(OrdersStore).put({ orderId });
    return found.isOk() && id !== '';
  }
}

// 2. The constant replaces the method.
class TeamBoard extends WaldeFeed {
  readonly params = z.object({ boardId: z.string(), column: z.number().optional() });
  readonly message = z.object({ at: z.string().transform((text) => new Date(text)) });
  readonly auth = WaldeAuth.pool(CustomersUserPool).optional();
  readonly authorize = WaldeFeed.ANY_PARAMS;
}

pin<Equals<WaldeFeedSubscriber<OrderStatus>['user'], WaldeUser<typeof CustomersUserPool>>>();
pin<Equals<WaldeFeedSubscriber<TeamBoard>['user'], Option<WaldeUser<typeof CustomersUserPool>>>>();
pin<Equals<WaldeFeedSubscriber<Announcements>['user'], never>>();

// 3. A feed class of any rule is a feed class, and the base is not one to instantiate.
const classes: readonly WaldeFeedClass[] = [Announcements, OrderStatus, TeamBoard];
void classes;
// @ts-expect-error -- params, message and auth are abstract.
class Incomplete extends WaldeFeed {}
void Incomplete;

class ShipOrder extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [OrderStatus.grant().publish(), Announcements.grant().publish(), TeamBoard.grant().publish()];

  async handler(): Promise<void> {
    // 4. The parameters and the message are the feed's.
    const published: Result<WaldeFeedReceipt, WaldeFeedMessageError | WaldeFeedPublishError> = await this.cloud()
      .feed(OrderStatus, { orderId: 'o-42' })
      .publish({ status: 'shipped' })
      .resolve();
    if (published.isErr()) {
      const reason: 'params-invalid' | 'message-invalid' | 'message-too-large' | 'throttled' | 'unavailable' | 'refused' = published.error.reason;
      void reason;
    }
    void this.cloud().feed(Announcements).publish({ text: 'We open at nine' });
    // 5. A transform's input is what the publisher passes.
    void this.cloud().feed(TeamBoard, { boardId: 'b' }).publish({ at: '2026-12-22' });

    // @ts-expect-error -- the feed has parameters.
    void this.cloud().feed(OrderStatus);
    // @ts-expect-error -- the parameter is a string.
    void this.cloud().feed(OrderStatus, { orderId: 42 });
    // @ts-expect-error -- the parameter is not declared.
    void this.cloud().feed(OrderStatus, { order: 'o-42' });
    // @ts-expect-error -- the feed takes no parameters.
    void this.cloud().feed(Announcements, { orderId: 'o-42' });
    // @ts-expect-error -- the message has no such status.
    void this.cloud().feed(OrderStatus, { orderId: 'o-42' }).publish({ status: 'lost' });
  }
}
void ShipOrder;

class NoGrant extends WaldeApi<undefined, void> {
  readonly inputSchema = WaldeInput.none();
  readonly permissions = [OrdersStore.grant().read(), Announcements.grant().publish(), OrderStatus.grant()];

  async handler(): Promise<void> {
    // @ts-expect-error -- the feed is not granted.
    void this.cloud().feed(TeamBoard, { boardId: 'b' });
    // @ts-expect-error -- the grant names no capability.
    void this.cloud().feed(OrderStatus, { orderId: 'o-42' }).publish({ status: 'paid' });
  }
}
void NoGrant;
