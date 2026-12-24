import type { WaldeFeedClass, WaldeFeedMessageOf, WaldeFeedParamsOf } from './feed';

/**
 * The project's feeds as the frontend types them: the generated
 * `dev/ui/types/walde-cloud-api/index.d.ts` (and its twin
 * `dev/cloud/src/walde-feeds-registry.ts`) augments it with
 * `feeds: { '<name>': typeof <Feed> }`, kept in sync by `walde feed
 * create`, `walde dev` and the push. With no feed the interface stays empty
 * and `walde.feed('<name>')` takes no name.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WaldeFeedsRegistry {}

type RegisteredFeedsOf<TRegistry> = TRegistry extends { feeds: infer TFeeds } ? TFeeds : Record<never, never>;

/** The kebab-case names of the project's feeds, or `never` when it declares none. */
export type WaldeFeedName = Extract<keyof RegisteredFeedsOf<WaldeFeedsRegistry>, string>;

/** The instance of the feed class the registry names `TName`. */
type RegisteredFeed<TName extends WaldeFeedName> =
  RegisteredFeedsOf<WaldeFeedsRegistry>[TName] extends infer TFeedClass extends WaldeFeedClass ? InstanceType<TFeedClass> : never;

/** The parameters of a feed, by its name; `undefined` for a feed without any. */
export type WaldeFeedParams<TName extends WaldeFeedName> = WaldeFeedParamsOf<RegisteredFeed<TName>>;

/** What a listener of a feed receives, by the feed's name. */
export type WaldeFeedMessage<TName extends WaldeFeedName> = WaldeFeedMessageOf<RegisteredFeed<TName>>;

/** The parameters `walde.feed()` takes after the name: none for a feed that declares none. */
export type WaldeNamedFeedParamsArgument<TName extends WaldeFeedName> =
  [WaldeFeedParams<TName>] extends [undefined] ? [] : [params: WaldeFeedParams<TName>];
