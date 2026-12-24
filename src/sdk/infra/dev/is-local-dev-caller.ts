import type { IncomingHttpHeaders } from 'http';

/** The header a local command sends. A page on another origin cannot send it without a preflight, which no guarded route answers. */
export const LOCAL_DEV_CALLER_HEADER = 'x-walde-dev';
export const LOCAL_DEV_CALLER_HEADER_VALUE = '1';

/** What the check reads of a request; an `http.IncomingMessage` has it. */
export interface LocalDevRequest {
  readonly headers: IncomingHttpHeaders;
  readonly socket: { readonly remoteAddress?: string | undefined };
}

const IPV4_MAPPED_PREFIX = '::ffff:';

function isLoopbackAddress(address: string): boolean {
  const plain = address.startsWith(IPV4_MAPPED_PREFIX) ? address.slice(IPV4_MAPPED_PREFIX.length) : address;
  return plain === '::1' || /^127(?:\.\d{1,3}){3}$/.test(plain);
}

/** Whether a `Host` header names this machine: `localhost` or a loopback address, with any port. */
function isLoopbackHost(host: string): boolean {
  const name = host.replace(/:\d+$/, '').toLowerCase();
  return name === 'localhost' || isLoopbackAddress(name.replace(/^\[(.*)\]$/, '$1'));
}

/**
 * Whether a request comes from a command on this machine: it carries the
 * header of the local commands, arrives from a loopback address, and names a
 * loopback host. The host refuses a page whose own domain was made to resolve
 * to this machine (DNS rebinding), which needs no preflight. `walde dev` listens on every interface, so a route that runs the project's code
 * on the caller's terms answers such a request alone, and sends no CORS
 * header.
 */
export function isLocalDevCaller(request: LocalDevRequest): boolean {
  return request.headers[LOCAL_DEV_CALLER_HEADER] === LOCAL_DEV_CALLER_HEADER_VALUE
    && isLoopbackAddress(request.socket.remoteAddress ?? '')
    && isLoopbackHost(request.headers.host ?? '');
}
