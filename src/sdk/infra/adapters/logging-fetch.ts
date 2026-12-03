import { FetchImplementation } from './http-request-handler';

/**
 * Options for `createLoggingFetch`.
 */
export interface LoggingFetchOptions {
  /**
   * The fetch implementation the logging wrapper relays through. Defaults to
   * the global fetch.
   */
  innerFetch?: FetchImplementation;
  /**
   * URL patterns for which the direct-request warning is suppressed. Entries
   * are regular expressions matched against the full request URL. Defaults
   * to the Cognito IdP domains of the platform stages — authentication
   * traffic is expected to bypass mediation and should not warn.
   */
  allowlist?: RegExp[];
  /**
   * Whether a service worker is present and mediating requests. When it
   * returns `false` (unsupported browser, first visit before activation),
   * the net logs a single notice once per session instead of warning per
   * request, so a worker-less page does not spam. Defaults to "absent".
   */
  isWorkerPresent?: () => boolean;
}

const DEFAULT_ALLOWLIST: RegExp[] = [
  /^https:\/\/cognito-idp\.[a-z0-9-]+\.amazonaws\.com\//,
];

/**
 * Creates a fetch implementation that fulfills every call by relaying it to
 * the network while logging that a direct network request happened — the
 * observability net around a mediation layer: unmediated traffic remains
 * visible as per-URL warnings, while mediated reads never reach this fetch
 * at all. Suppressed URLs (allowlist) relay silently; a worker-less session
 * logs one notice instead of per-request warnings.
 */
export function createLoggingFetch(options: LoggingFetchOptions = {}): FetchImplementation {
  const innerFetch: FetchImplementation = options.innerFetch ?? ((input, init) => globalThis.fetch(input, init));
  const allowlist = options.allowlist ?? DEFAULT_ALLOWLIST;
  const isWorkerPresent = options.isWorkerPresent ?? (() => false);
  let noticeLogged = false;

  const isAllowed = (url: string): boolean => allowlist.some((pattern) => pattern.test(url));

  const relay: FetchImplementation = async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    if (isAllowed(url)) {
      return innerFetch(input, init);
    }
    if (isWorkerPresent()) {
      console.warn(`[walde-sdk] direct network request (not mediated): ${url}`);
      return innerFetch(input, init);
    }
    if (!noticeLogged) {
      noticeLogged = true;
      console.info('[walde-sdk] no service worker present; requests go directly to the network');
    }
    return innerFetch(input, init);
  };
  return relay;
}
