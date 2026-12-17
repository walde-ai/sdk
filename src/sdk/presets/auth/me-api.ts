import type { Option, Result } from '@/std';
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeAuth, type WaldeAuthRule } from '@/sdk/domain/entities/auth-rule';
import type { WaldeAnyGrant } from '@/sdk/domain/entities/grant/walde-grant';
import type { PoolUser } from '@/sdk/domain/entities/pool-user';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import type { WaldeUserPoolClass } from '@/sdk/domain/entities/user-pool';
import type { WaldeError } from '@/sdk/domain/errors';
import type { WaldeAuthMe } from './auth-me';

/** The constructor `WaldeAuthMeApi.for(pool)` returns. */
export type WaldeAuthMeApiClass = new () => WaldeAuthMeApi;

/** The part of the handler's cloud client the `me` API uses. */
interface MeUserPoolClient {
  userPool(pool: WaldeUserPoolClass): {
    user(identity: { readonly id: string }): {
      get(): { resolve(): Promise<Result<Option<PoolUser>, WaldeError>> };
    };
  };
}

const ME_API_CLASSES = new WeakMap<WaldeUserPoolClass, WaldeAuthMeApiClass>();

/**
 * `WaldeAuthMeApi`, the `me` API of the auth preset: it answers the signed-in
 * user of one pool as a `WaldeAuthMe`. `WaldeAuthMeApi.for(pool)` returns the
 * API for a pool: it requires a signed-in user of that pool and grants itself
 * `read` on it, which allows `AdminGetUser` and `AdminListGroupsForUser`.
 */
export abstract class WaldeAuthMeApi extends WaldeApi<undefined, WaldeAuthMe> {
  readonly inputSchema = WaldeInput.none();

  /** The pool whose signed-in user the API answers. */
  protected abstract readonly mePool: WaldeUserPoolClass;

  /**
   * The `me` API of a pool. One class per pool, so every call returns the
   * same class.
   */
  static for(pool: WaldeUserPoolClass): WaldeAuthMeApiClass {
    const existing = ME_API_CLASSES.get(pool);
    if (existing !== undefined) {
      return existing;
    }
    class Me extends WaldeAuthMeApi {
      readonly auth: WaldeAuthRule = WaldeAuth.pool(pool);
      readonly permissions: readonly WaldeAnyGrant[] = Object.freeze([pool.grant().read()]);
      protected readonly mePool: WaldeUserPoolClass = pool;
    }
    ME_API_CLASSES.set(pool, Me);
    return Me;
  }

  async handler(): Promise<WaldeAuthMe> {
    const caller = (this as unknown as { user(): { readonly id: string } }).user();
    const cloud = this.cloud() as unknown as MeUserPoolClient;
    const found = await cloud.userPool(this.mePool).user({ id: caller.id }).get().resolve();
    if (found.isErr()) {
      throw found.unwrapErr();
    }
    const user = found.unwrap();
    if (!user.isSome()) {
      throw new Error(`The signed-in user ${caller.id} is not in the user pool.`);
    }
    const record = user.value;
    return Object.freeze({
      id: record.id,
      email: record.email,
      emailVerified: record.emailVerified,
      name: record.name.isSome() ? record.name.value : '',
      groups: Object.freeze([...record.groups].map(String).sort()),
      linkedProviders: Object.freeze([...record.linkedProviders]),
      createdAt: record.createdAt,
    });
  }
}
