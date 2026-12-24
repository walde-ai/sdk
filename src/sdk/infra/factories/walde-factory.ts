import { FetchFilesUploadTransport } from '@/sdk/infra/adapters/files/fetch-files-upload-transport';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import { AnswerMfaCode } from '@/sdk/domain/interactors/auth/answer-mfa-code';
import { AnswerNewPassword } from '@/sdk/domain/interactors/auth/answer-new-password';
import { ChangeSessionPassword } from '@/sdk/domain/interactors/auth/change-session-password';
import { CompleteMfaSetup } from '@/sdk/domain/interactors/auth/complete-mfa-setup';
import { CompletePasswordReset } from '@/sdk/domain/interactors/auth/complete-password-reset';
import { CompleteGoogleSignIn } from '@/sdk/domain/interactors/auth/complete-google-sign-in';
import { ConfirmSignUp } from '@/sdk/domain/interactors/auth/confirm-sign-up';
import { DisableSessionMfa } from '@/sdk/domain/interactors/auth/disable-session-mfa';
import { EnableSessionMfa } from '@/sdk/domain/interactors/auth/enable-session-mfa';
import { ResendConfirmationCode } from '@/sdk/domain/interactors/auth/resend-confirmation-code';
import { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import { ResolveSessionUser } from '@/sdk/domain/interactors/auth/resolve-session-user';
import { SignInUser } from '@/sdk/domain/interactors/auth/sign-in-user';
import { SignOutSession } from '@/sdk/domain/interactors/auth/sign-out-session';
import { SignUpUser } from '@/sdk/domain/interactors/auth/sign-up-user';
import { StartGoogleSignIn } from '@/sdk/domain/interactors/auth/start-google-sign-in';
import { StartPasswordReset } from '@/sdk/domain/interactors/auth/start-password-reset';
import { StartSessionMfaSetup } from '@/sdk/domain/interactors/auth/start-session-mfa-setup';
import type { IAuthRefreshLock } from '@/sdk/domain/ports/out/auth-refresh-lock';
import type { IAuthSessionStore } from '@/sdk/domain/ports/out/auth-session-store';
import type { WaldeAuthStorage } from '@/sdk/domain/ports/out/auth-storage';
import type { ICloudApiPathSource } from '@/sdk/domain/ports/out/cloud-api-path-source';
import type { ICloudApiTokenSource } from '@/sdk/domain/ports/out/cloud-api-token-source';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import { FetchOAuthTokenExchanger } from '../adapters/auth/fetch-oauth-token-exchanger';
import { FetchUserPoolIdentityProvider } from '../adapters/auth/fetch-user-pool-identity-provider';
import { FrontendUserPoolManifestReader } from '../adapters/auth/frontend-user-pool-manifest-reader';
import { InProcessAuthRefreshLock } from '../adapters/auth/in-process-auth-refresh-lock';
import {
  LocalStorageAuthSessionStore,
  type StorageEventTargetLike,
} from '../adapters/auth/local-storage-auth-session-store';
import { MemoryAuthSessionStore } from '../adapters/auth/memory-auth-session-store';
import { ManifestCloudApiPathSource } from '../adapters/manifest-cloud-api-path-source';
import { SessionCloudApiTokenSource } from '../adapters/auth/session-cloud-api-token-source';
import {
  SessionStorageOAuthTransactionStore,
  resolveSessionStorage,
} from '../adapters/auth/session-storage-oauth-transaction-store';
import { SystemClock } from '../adapters/auth/system-clock';
import { UserPoolSessionRegistry } from '../adapters/auth/user-pool-session-registry';
import { WebCryptoSrpCrypto } from '../adapters/auth/web-crypto-srp-crypto';
import { WindowBrowserNavigator } from '../adapters/auth/window-browser-navigator';
import {
  WebLocksAuthRefreshLock,
  type WebLockManagerLike,
} from '../adapters/auth/web-locks-auth-refresh-lock';
import { FrontendHttpClient } from '../adapters/frontend-http-client';
import { FrontendSiteOriginSource } from '../adapters/frontend-site-origin-source';
import { FeedSessionFactory } from './feed-session-factory';
import type { AuthDependencies } from '../futures/auth-dependencies';
import { WaldeFuture } from '../futures/walde-future';
import { FrontendContentDtoMapper } from '../mappers/dto/frontend-content-dto-mapper';
import { ManifestDtoMapper } from '../mappers/dto/manifest-dto-mapper';
import { UserPoolManifestDtoMapper } from '../mappers/dto/user-pool-manifest-dto-mapper';

const BROWSER_CONTENT_PATH = '/_walde/content';

function isValidStorage(candidate: unknown): candidate is WaldeAuthStorage {
  if (candidate === undefined || candidate === null || typeof candidate !== 'object') {
    return false;
  }
  const storage = candidate as Partial<WaldeAuthStorage>;
  return (
    typeof storage.getItem === 'function' &&
    typeof storage.setItem === 'function' &&
    typeof storage.removeItem === 'function'
  );
}

function resolveBrowserStorage(): WaldeAuthStorage | null {
  try {
    if (typeof window !== 'undefined' && window !== null) {
      return isValidStorage(window.localStorage) ? window.localStorage : null;
    }
    // Outside a browser (Node), avoid triggering Node's experimental
    // `localStorage` getter warning when `--localstorage-file` is unset; honor
    // an explicitly installed data property on `globalThis` (such as tests).
    const descriptor = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
    if (descriptor !== undefined && 'value' in descriptor && isValidStorage(descriptor.value)) {
      return descriptor.value;
    }
    return null;
  } catch {
    return null;
  }
}

function resolveStorageEventTarget(): StorageEventTargetLike | null {
  if (
    typeof window !== 'undefined' &&
    typeof window.addEventListener === 'function' &&
    typeof window.removeEventListener === 'function'
  ) {
    return window as unknown as StorageEventTargetLike;
  }
  return null;
}

function resolveRefreshLock(): IAuthRefreshLock {
  if (
    typeof navigator !== 'undefined' &&
    navigator !== null &&
    typeof (navigator as unknown as { locks?: WebLockManagerLike }).locks?.request === 'function'
  ) {
    return new WebLocksAuthRefreshLock((navigator as unknown as { locks: WebLockManagerLike }).locks);
  }
  return new InProcessAuthRefreshLock();
}

/**
 * Picks the session store: the `authStorage` the caller passed, else the
 * browser's `localStorage` (with the `storage` event for other tabs), else
 * memory. Every choice is one store per `WaldeFuture`, shared by its `auth()`
 * and `cloud()` facades.
 */
function resolveSessionStore(authStorage: WaldeAuthStorage | undefined): {
  readonly sessionStore: IAuthSessionStore;
  readonly mayHoldSession: () => boolean;
} {
  if (authStorage !== undefined) {
    if (!isValidStorage(authStorage)) {
      throw new WaldeConfigurationError(
        'MakeWalde({ authStorage }) needs an object with getItem, setItem, and removeItem methods.',
      );
    }
    return {
      sessionStore: new LocalStorageAuthSessionStore(authStorage, null),
      mayHoldSession: (): boolean => true,
    };
  }
  const storage = resolveBrowserStorage();
  if (storage !== null) {
    return {
      sessionStore: new LocalStorageAuthSessionStore(storage, resolveStorageEventTarget()),
      mayHoldSession: (): boolean => true,
    };
  }
  const memory = new MemoryAuthSessionStore();
  return { sessionStore: memory, mayHoldSession: (): boolean => !memory.isEmpty() };
}

function buildAuthDependencies(
  siteOrigin: SiteOriginSource,
  cloudHttpClient: FrontendHttpClient,
  authStorage: WaldeAuthStorage | undefined,
): {
  readonly authDependencies: AuthDependencies;
  readonly cloudApiTokenSource: ICloudApiTokenSource;
  readonly cloudApiPathSource: ICloudApiPathSource;
  readonly mayHoldSession: () => boolean;
} {
  const { sessionStore, mayHoldSession } = resolveSessionStore(authStorage);
  const refreshLock = resolveRefreshLock();
  const clock = new SystemClock();
  const userMapper = new IdTokenUserMapper();
  const manifestReader = new FrontendUserPoolManifestReader(
    siteOrigin,
    cloudHttpClient,
    new UserPoolManifestDtoMapper(),
  );
  const identityProvider = new FetchUserPoolIdentityProvider();
  const webCrypto = new WebCryptoSrpCrypto();
  const srpClient = new CognitoSrpClient(webCrypto);
  const oauthTransactions = new SessionStorageOAuthTransactionStore(resolveSessionStorage());
  const browserNavigator = new WindowBrowserNavigator();
  const sessionRegistry = new UserPoolSessionRegistry({
    manifestReader,
    identityProvider,
    sessionStore,
    refreshLock,
    clock,
    userMapper,
  });

  const resolveSessionTokens = new ResolveSessionTokens(sessionRegistry);
  const authDependencies: AuthDependencies = {
    manifestReader,
    sessionRegistry,
    signUpUser: new SignUpUser(manifestReader, identityProvider),
    confirmSignUp: new ConfirmSignUp(manifestReader, identityProvider),
    resendConfirmationCode: new ResendConfirmationCode(manifestReader, identityProvider),
    signInUser: new SignInUser(identityProvider, srpClient, sessionRegistry, siteOrigin, clock),
    answerNewPassword: new AnswerNewPassword(identityProvider, sessionRegistry, siteOrigin),
    answerMfaCode: new AnswerMfaCode(identityProvider, sessionRegistry, siteOrigin),
    completeMfaSetup: new CompleteMfaSetup(identityProvider, sessionRegistry, siteOrigin),
    startPasswordReset: new StartPasswordReset(manifestReader, identityProvider),
    completePasswordReset: new CompletePasswordReset(manifestReader, identityProvider),
    resolveSessionUser: new ResolveSessionUser(sessionRegistry),
    resolveSessionTokens,
    changeSessionPassword: new ChangeSessionPassword(sessionRegistry, identityProvider),
    signOutSession: new SignOutSession(sessionRegistry),
    startSessionMfaSetup: new StartSessionMfaSetup(sessionRegistry, identityProvider, siteOrigin, userMapper),
    enableSessionMfa: new EnableSessionMfa(sessionRegistry, identityProvider),
    disableSessionMfa: new DisableSessionMfa(sessionRegistry, identityProvider),
    startGoogleSignIn: new StartGoogleSignIn(manifestReader, oauthTransactions, browserNavigator, webCrypto),
    completeGoogleSignIn: new CompleteGoogleSignIn(
      sessionRegistry,
      oauthTransactions,
      browserNavigator,
      new FetchOAuthTokenExchanger(),
    ),
  };

  const cloudApiTokenSource: ICloudApiTokenSource = new SessionCloudApiTokenSource(
    manifestReader,
    resolveSessionTokens,
    mayHoldSession,
  );

  return { authDependencies, cloudApiTokenSource, cloudApiPathSource: new ManifestCloudApiPathSource(manifestReader), mayHoldSession };
}

/**
 * Factory for creating properly configured Walde instances
 */
export class WaldeFactory {
  /**
   * Create a Walde instance with all dependencies
   */
  static create(config?: { url?: string; authStorage?: WaldeAuthStorage }): WaldeFuture {
    const contentBaseUrl = WaldeFactory.resolveContentBaseUrl(config?.url);
    const siteBaseUrl = WaldeFactory.resolveSiteBaseUrl(config?.url);
    const httpClient = new FrontendHttpClient(contentBaseUrl);
    const cloudHttpClient = new FrontendHttpClient(siteBaseUrl);
    const manifestMapper = new ManifestDtoMapper();
    const contentMapper = new FrontendContentDtoMapper();
    const siteOrigin = new FrontendSiteOriginSource(siteBaseUrl);
    const { authDependencies, cloudApiTokenSource, cloudApiPathSource, mayHoldSession } = buildAuthDependencies(
      siteOrigin,
      cloudHttpClient,
      config?.authStorage,
    );

    const feedSessions = new FeedSessionFactory({
      siteBaseUrl,
      resolveSessionTokens: authDependencies.resolveSessionTokens,
      sessionRegistry: authDependencies.sessionRegistry,
      mayHoldSession,
    });

    return new WaldeFuture(
      httpClient,
      cloudHttpClient,
      manifestMapper,
      contentMapper,
      siteOrigin,
      authDependencies,
      cloudApiTokenSource,
      cloudApiPathSource,
      {
        siteOrigin: siteBaseUrl,
        transport: new FetchFilesUploadTransport((input, init) => fetch(input, init)),
        now: (): Date => new Date(),
      },
      () => feedSessions.shared(),
    );
  }

  private static resolveContentBaseUrl(url?: string): string {
    if (url) {
      if (!url.includes(BROWSER_CONTENT_PATH)) {
        const normalized = url.endsWith('/') ? url.slice(0, -1) : url;
        return `${normalized}${BROWSER_CONTENT_PATH}`;
      }
      return url;
    }
    if (typeof window !== 'undefined') {
      return `${window.location.origin}${BROWSER_CONTENT_PATH}`;
    }
    throw new WaldeConfigurationError(
      `A URL is required when using MakeWalde outside the browser. Provide a url in the config: MakeWalde({ url: "https://your-site.example.com${BROWSER_CONTENT_PATH}" })`
    );
  }

  private static resolveSiteBaseUrl(url?: string): string {
    if (url) {
      const normalized = url.endsWith('/') ? url.slice(0, -1) : url;
      if (normalized.endsWith(BROWSER_CONTENT_PATH)) {
        return normalized.slice(0, normalized.length - BROWSER_CONTENT_PATH.length);
      }
      return normalized;
    }
    if (typeof window !== 'undefined') {
      return window.location.origin;
    }
    throw new WaldeConfigurationError(
      `A URL is required when using MakeWalde outside the browser. Provide a url in the config: MakeWalde({ url: "https://your-site.example.com${BROWSER_CONTENT_PATH}" })`
    );
  }
}
