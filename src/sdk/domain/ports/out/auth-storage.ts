/**
 * The synchronous key-value storage the frontend SDK keeps user pool sessions
 * in, one JSON item per pool under `walde.auth.<pool>`. The browser's
 * `localStorage` satisfies it; a Node process passes its own (a file, a
 * keychain, a plain object) to `MakeWalde({ url, authStorage })` to keep a
 * session across processes. The values it holds are tokens: store them where
 * only the user can read them.
 */
export interface WaldeAuthStorage {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}
