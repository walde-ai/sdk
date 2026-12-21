/**
 * The project's file stores as the frontend types them: the generated
 * `dev/ui/types/walde-cloud-api/index.d.ts` (and its twin
 * `dev/cloud/src/walde-files-registry.ts`) augments it with
 * `stores: { '<name>': typeof <Store> }`, kept in sync by `walde files
 * create`, `walde dev` and the push. With no file store the interface stays
 * empty and `walde.files('<name>')` takes no name.
 */
// eslint-disable-next-line @typescript-eslint/no-empty-interface
export interface WaldeFilesRegistry {}

type RegisteredStoresOf<TRegistry> = TRegistry extends { stores: infer TStores } ? TStores : Record<never, never>;

/** The kebab-case names of the project's file stores, or `never` when it declares none. */
export type WaldeFilesName = Extract<keyof RegisteredStoresOf<WaldeFilesRegistry>, string>;

/** The store class the registry names `TName`. */
export type WaldeRegisteredFiles<TName extends WaldeFilesName> = RegisteredStoresOf<WaldeFilesRegistry>[TName];
