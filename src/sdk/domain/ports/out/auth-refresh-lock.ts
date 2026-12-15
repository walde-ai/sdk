/**
 * Mutual-exclusion lock serializing token refreshes per pool across tabs (Web
 * Locks) or within a single process.
 */
export interface IAuthRefreshLock {
  run<T>(name: string, task: () => Promise<T>): Promise<T>;
}
