import { createHash, randomBytes, timingSafeEqual } from 'crypto';
import type * as http from 'http';

import {
  type FederatedNativeUserStatus,
  decideFederatedLink,
} from '@/sdk/domain/entities/auth/decide-federated-link';
import type { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import { userPoolUsername } from '@/sdk/domain/entities/user-pool';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { LocalUserPoolUserRecord } from '../local-user-pool-store';
import type { LocalAuthPoolEntry } from './local-auth-server';
import type { LocalAuthConsole } from './local-auth-console';
import type { LocalAuthStateStore } from './local-auth-state-store';
import { LocalGoogleConsentPage } from './local-google-consent-page';
import type { LocalTokenIssuer } from './local-token-issuer';

const AUTHORIZATION_CODE_TTL_MS = 5 * 60 * 1000;
const RANDOM_PASSWORD_LENGTH = 64;
const RANDOM_PASSWORD_ALPHABET =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789!#$%&*+-.:;=?@^_~';
const GOOGLE_PROVIDER_NAME = 'Google';
const MAX_FORM_BYTES = 64 * 1024;

/** The authorize parameters the consent form carries back unchanged. */
const AUTHORIZE_PARAMS = [
  'response_type',
  'client_id',
  'redirect_uri',
  'identity_provider',
  'scope',
  'state',
  'code_challenge',
  'code_challenge_method',
] as const;

type AuthorizeParams = Record<(typeof AUTHORIZE_PARAMS)[number], string>;

interface IssuedAuthorizationCode {
  readonly poolName: string;
  readonly sub: string;
  readonly clientId: string;
  readonly redirectUri: string;
  readonly codeChallenge: string;
  readonly expiresAtMs: number;
}

export interface LocalOAuthEndpointsDeps {
  readonly tokenIssuer: LocalTokenIssuer;
  readonly stateStore: LocalAuthStateStore;
  readonly verifierFactory: SrpVerifierFactory;
  readonly authConsole: LocalAuthConsole;
  readonly clock: IClock;
  readonly consentPage?: LocalGoogleConsentPage;
}

function sha256Base64Url(value: string): string {
  return createHash('sha256').update(value, 'ascii').digest('base64url');
}

function constantTimeEqual(left: string, right: string): boolean {
  const leftBuf = Buffer.from(left, 'utf8');
  const rightBuf = Buffer.from(right, 'utf8');
  return leftBuf.length === rightBuf.length && timingSafeEqual(leftBuf, rightBuf);
}

function randomPassword(): string {
  const bytes = randomBytes(RANDOM_PASSWORD_LENGTH);
  let password = '';
  for (const byte of bytes) {
    password += RANDOM_PASSWORD_ALPHABET[byte % RANDOM_PASSWORD_ALPHABET.length];
  }
  return password;
}

/**
 * A stable Google-shaped subject for a simulated account: 21 digits derived
 * from the email, so signing in again with the same email is the same Google
 * identity.
 */
export function localGoogleSubject(email: string): string {
  const digest = createHash('sha256').update(`walde-local-google:${userPoolUsername(email)}`, 'utf8').digest('hex');
  return (BigInt(`0x${digest}`) % 10n ** 21n).toString().padStart(21, '0');
}

function nativeStatusOf(user: LocalUserPoolUserRecord): FederatedNativeUserStatus {
  if (user.status === 'CONFIRMED') {
    return 'CONFIRMED';
  }
  if (user.status === 'UNCONFIRMED') {
    return 'UNCONFIRMED';
  }
  return 'OTHER';
}

interface LinkedIdentity {
  readonly userId: string;
  readonly providerName: string;
  readonly providerType: string;
  readonly issuer: null;
  readonly primary: boolean;
  readonly dateCreated: number;
}

/**
 * Adds the Google identity to a user's `identities` attribute, the JSON array
 * Cognito keeps on a native user after `AdminLinkProviderForUser`.
 */
function withGoogleIdentity(
  attributes: Readonly<Record<string, string>>,
  googleSub: string,
  nowMs: number,
): Record<string, string> {
  let identities: LinkedIdentity[] = [];
  const raw = attributes['identities'];
  if (typeof raw === 'string') {
    try {
      const parsed: unknown = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        identities = parsed as LinkedIdentity[];
      }
    } catch {
      identities = [];
    }
  }
  const linked = identities.some(
    (identity) => identity.providerName === GOOGLE_PROVIDER_NAME && identity.userId === googleSub,
  );
  if (!linked) {
    identities = [
      ...identities,
      {
        userId: googleSub,
        providerName: GOOGLE_PROVIDER_NAME,
        providerType: GOOGLE_PROVIDER_NAME,
        issuer: null,
        primary: false,
        dateCreated: nowMs,
      },
    ];
  }
  return { ...attributes, identities: JSON.stringify(identities) };
}

function escapeHtml(value: string): string {
  return value.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

/**
 * The OAuth 2.0 endpoints the local auth server of `walde dev` serves for a
 * pool with an identity provider, in place of the Cognito domain:
 * `/_walde/auth/<pool>/oauth2/authorize` renders `LocalGoogleConsentPage` and,
 * once submitted, applies `decideFederatedLink` to the local pool store before
 * redirecting to the callback with a code; `/_walde/auth/<pool>/oauth2/token`
 * exchanges that code and its PKCE verifier for tokens signed with the local
 * signing keys, in the shape of Cognito's token response. Codes live in memory
 * for five minutes and are single use.
 */
export class LocalOAuthEndpoints {
  private readonly codes = new Map<string, IssuedAuthorizationCode>();
  private readonly consentPage: LocalGoogleConsentPage;

  constructor(private readonly deps: LocalOAuthEndpointsDeps) {
    this.consentPage = deps.consentPage ?? new LocalGoogleConsentPage();
  }

  async handle(
    pool: LocalAuthPoolEntry,
    endpoint: 'authorize' | 'token',
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<void> {
    const pathname = (request.url ?? '/').split('?')[0];
    const method = request.method ?? 'GET';
    let statusCode: number;
    try {
      if (endpoint === 'authorize' && method === 'GET') {
        statusCode = this.renderConsent(pool, request, response);
      } else if (endpoint === 'authorize' && method === 'POST') {
        statusCode = await this.submitConsent(pool, request, response);
      } else if (endpoint === 'token' && method === 'OPTIONS') {
        statusCode = 204;
        this.setCorsHeaders(response);
        response.statusCode = 204;
        response.end();
      } else if (endpoint === 'token' && method === 'POST') {
        statusCode = await this.exchangeCode(pool, request, response);
      } else {
        statusCode = 404;
        this.writeJson(response, 404, { error: 'not_found' });
      }
    } catch {
      statusCode = 500;
      this.writeJson(response, 500, { error: 'server_error' });
    }
    this.deps.authConsole.logRequest({
      pathname,
      operation: endpoint === 'authorize' ? 'OAuth2Authorize' : 'OAuth2Token',
      statusCode,
    });
  }

  private renderConsent(
    pool: LocalAuthPoolEntry,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): number {
    const query = new URL(request.url ?? '/', 'http://localhost').searchParams;
    const params = this.readAuthorizeParams(pool, query);
    if (typeof params === 'string') {
      return this.writeHtmlError(response, params);
    }
    const html = this.consentPage.render({
      poolName: pool.definition.name,
      actionPath: `/_walde/auth/${pool.definition.name}/oauth2/authorize`,
      authorizeParams: params,
    });
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Cache-Control', 'no-store');
    response.end(html);
    return 200;
  }

  private async submitConsent(
    pool: LocalAuthPoolEntry,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<number> {
    const form = new URLSearchParams(await this.readBody(request));
    const params = this.readAuthorizeParams(pool, form);
    if (typeof params === 'string') {
      return this.writeHtmlError(response, params);
    }

    if (form.get('action') === 'cancel') {
      return this.redirectToCallback(response, params, {
        error: 'access_denied',
        error_description: 'The user cancelled the Google sign-in.',
      });
    }

    const rawEmail = (form.get('email') ?? '').trim();
    if (rawEmail.length === 0 || !rawEmail.includes('@')) {
      return this.writeHtmlError(response, 'Enter the email the simulated Google account reports.');
    }
    const rawName = (form.get('name') ?? '').trim();
    const nowMs = this.deps.clock.nowMs();

    const existing = await pool.store.findByEmail(userPoolUsername(rawEmail));
    const native = existing.isSome() ? existing.value : null;
    const decision = decideFederatedLink({
      emailVerified: form.get('email_verified') ?? 'false',
      email: rawEmail,
      name: rawName.length > 0 ? rawName : undefined,
      nativeUser: native === null ? null : { username: native.username, status: nativeStatusOf(native) },
    });

    if (decision.kind !== 'refuse' && native !== null && !native.enabled) {
      return this.redirectToCallback(response, params, {
        error: 'invalid_request',
        error_description: 'User is disabled.',
      });
    }

    const googleSub = localGoogleSubject(rawEmail);
    let user: LocalUserPoolUserRecord;
    switch (decision.kind) {
      case 'refuse':
        // The shape Cognito redirects with when the PreSignUp trigger refuses a sign-up.
        return this.redirectToCallback(response, params, {
          error: 'invalid_request',
          error_description: `PreSignUp failed with error ${decision.message}`,
        });
      case 'link': {
        const target = native as LocalUserPoolUserRecord;
        user = await pool.store.saveUser({
          ...target,
          attributes: withGoogleIdentity(target.attributes, googleSub, nowMs),
        });
        break;
      }
      case 'confirm-and-link': {
        const target = native as LocalUserPoolUserRecord;
        const srp = await this.deps.verifierFactory.create({
          userPoolId: pool.identity.userPoolId,
          userIdForSrp: target.username,
          password: randomPassword(),
        });
        user = await pool.store.saveUser({
          ...target,
          status: 'CONFIRMED',
          srp,
          codes: target.codes.filter((code) => code.purpose !== 'confirm-sign-up'),
          attributes: withGoogleIdentity(
            { ...target.attributes, email_verified: 'true' },
            googleSub,
            nowMs,
          ),
        });
        break;
      }
      case 'create-and-link': {
        const srp = await this.deps.verifierFactory.create({
          userPoolId: pool.identity.userPoolId,
          userIdForSrp: decision.email,
          password: randomPassword(),
        });
        const attributes: Record<string, string> = { email: decision.email, email_verified: 'true' };
        if (decision.name.length > 0) {
          attributes.name = decision.name;
        }
        user = await pool.store.createUser({
          email: decision.email,
          attributes: withGoogleIdentity(attributes, googleSub, nowMs),
          status: 'CONFIRMED',
          enabled: true,
          groups: [],
          srp,
          codes: [],
          totp: { state: 'none', secret: '' },
          sessions: [],
        });
        break;
      }
      default: {
        const exhaustive: never = decision;
        throw new Error(`Unhandled link decision: ${String(exhaustive)}`);
      }
    }

    const code = randomBytes(32).toString('base64url');
    this.pruneExpiredCodes(nowMs);
    this.codes.set(code, {
      poolName: pool.definition.name,
      sub: user.sub,
      clientId: params.client_id,
      redirectUri: params.redirect_uri,
      codeChallenge: params.code_challenge,
      expiresAtMs: nowMs + AUTHORIZATION_CODE_TTL_MS,
    });
    return this.redirectToCallback(response, params, { code });
  }

  private async exchangeCode(
    pool: LocalAuthPoolEntry,
    request: http.IncomingMessage,
    response: http.ServerResponse,
  ): Promise<number> {
    const form = new URLSearchParams(await this.readBody(request));
    const nowMs = this.deps.clock.nowMs();

    if (form.get('grant_type') !== 'authorization_code') {
      return this.writeJson(response, 400, { error: 'unsupported_grant_type' });
    }
    if (form.get('client_id') !== pool.identity.clientId) {
      return this.writeJson(response, 400, { error: 'invalid_client' });
    }

    const code = form.get('code') ?? '';
    const issued = this.codes.get(code);
    this.codes.delete(code);
    const verifier = form.get('code_verifier') ?? '';
    if (
      issued === undefined ||
      issued.poolName !== pool.definition.name ||
      issued.expiresAtMs <= nowMs ||
      issued.clientId !== form.get('client_id') ||
      issued.redirectUri !== form.get('redirect_uri') ||
      verifier.length < 43 ||
      !constantTimeEqual(sha256Base64Url(verifier), issued.codeChallenge)
    ) {
      return this.writeJson(response, 400, { error: 'invalid_grant' });
    }

    const userOpt = await pool.store.findBySub(issued.sub);
    if (userOpt.isNone() || !userOpt.value.enabled) {
      return this.writeJson(response, 400, { error: 'invalid_grant' });
    }

    const tokens = await this.deps.tokenIssuer.issueInitialTokens({
      identity: pool.identity,
      user: userOpt.value,
    });
    await this.deps.stateStore.saveRefreshToken({
      authDirectory: pool.store.authDirectory,
      refreshToken: tokens.refreshToken,
      sub: userOpt.value.sub,
      originJti: tokens.originJti,
      authTime: tokens.authTime,
      nowMs,
      expiresAtMs: tokens.refreshExpiresAtMs,
    });
    return this.writeJson(response, 200, {
      id_token: tokens.idToken,
      access_token: tokens.accessToken,
      refresh_token: tokens.refreshToken,
      expires_in: tokens.expiresIn,
      token_type: tokens.tokenType,
    });
  }

  /**
   * Reads and checks an authorize request. Answers the parameters, or the
   * message of the error page when the request cannot be trusted with a
   * redirect (a wrong client, callback, or PKCE method).
   */
  private readAuthorizeParams(pool: LocalAuthPoolEntry, source: URLSearchParams): AuthorizeParams | string {
    const params = {} as AuthorizeParams;
    for (const name of AUTHORIZE_PARAMS) {
      params[name] = source.get(name) ?? '';
    }
    if (params.client_id !== pool.identity.clientId) {
      return `Unknown client_id for the local user pool "${pool.definition.name}".`;
    }
    let redirectUri: URL;
    try {
      redirectUri = new URL(params.redirect_uri);
    } catch {
      return 'redirect_uri must be an absolute URL.';
    }
    if (
      (redirectUri.protocol !== 'http:' && redirectUri.protocol !== 'https:') ||
      redirectUri.pathname !== pool.definition.oauthCallbackPath ||
      redirectUri.search !== '' ||
      redirectUri.hash !== ''
    ) {
      return `redirect_uri must be a site origin followed by the pool's callback path "${pool.definition.oauthCallbackPath}".`;
    }
    if (params.response_type !== 'code') {
      return 'response_type must be "code".';
    }
    if (params.identity_provider !== GOOGLE_PROVIDER_NAME) {
      return 'identity_provider must be "Google".';
    }
    if (params.code_challenge_method !== 'S256' || params.code_challenge.length === 0) {
      return 'A PKCE code_challenge with code_challenge_method "S256" is required.';
    }
    return params;
  }

  private redirectToCallback(
    response: http.ServerResponse,
    params: AuthorizeParams,
    values: Readonly<Record<string, string>>,
  ): number {
    const target = new URL(params.redirect_uri);
    for (const [name, value] of Object.entries(values)) {
      target.searchParams.set(name, value);
    }
    if (params.state.length > 0) {
      target.searchParams.set('state', params.state);
    }
    response.statusCode = 302;
    response.setHeader('Location', target.toString());
    response.setHeader('Cache-Control', 'no-store');
    response.end();
    return 302;
  }

  private pruneExpiredCodes(nowMs: number): void {
    for (const [code, issued] of this.codes) {
      if (issued.expiresAtMs <= nowMs) {
        this.codes.delete(code);
      }
    }
  }

  private async readBody(request: http.IncomingMessage): Promise<string> {
    const chunks: Uint8Array[] = [];
    let size = 0;
    for await (const chunk of request) {
      const bytes = chunk as Uint8Array;
      size += bytes.byteLength;
      if (size > MAX_FORM_BYTES) {
        throw new Error('Form body too large');
      }
      chunks.push(bytes);
    }
    return Buffer.concat(chunks).toString('utf8');
  }

  private writeHtmlError(response: http.ServerResponse, message: string): number {
    response.statusCode = 400;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.end(
      `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Simulated Google sign-in · walde dev</title></head><body><h1>Simulated Google sign-in</h1><p>${escapeHtml(message)}</p></body></html>`,
    );
    return 400;
  }

  private setCorsHeaders(response: http.ServerResponse): void {
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Methods', 'POST, OPTIONS');
    response.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');
  }

  private writeJson(response: http.ServerResponse, statusCode: number, body: unknown): number {
    response.statusCode = statusCode;
    response.setHeader('Content-Type', 'application/json');
    response.setHeader('Cache-Control', 'no-store');
    this.setCorsHeaders(response);
    response.end(JSON.stringify(body));
    return statusCode;
  }
}
