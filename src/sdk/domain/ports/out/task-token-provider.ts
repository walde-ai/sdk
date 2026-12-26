/** The credential by which the platform knows the site and the role of the running code. */
export interface ITaskTokenProvider {
  /** A token that is valid for a while yet. Parallel callers share one exchange. */
  token(): Promise<string>;

  /** The platform refused this token, so the next caller gets another. A token that has been replaced already changes nothing. */
  forget(token: string): void;
}
