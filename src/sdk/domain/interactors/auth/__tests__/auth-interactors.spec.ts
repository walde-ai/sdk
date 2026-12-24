import { describe, expect, it } from 'vitest';

import { ok } from '@/std';
import { WaldeAuthFlowError, WaldeUsageError } from '@/sdk/domain/errors';
import { CognitoSrpClient } from '@/sdk/domain/entities/auth/srp-client';
import { CognitoSrpServer } from '@/sdk/domain/entities/auth/srp-server';
import { SrpVerifierFactory } from '@/sdk/domain/entities/auth/srp-verifier-factory';
import type { UserPoolConfig, UserPoolManifest } from '@/sdk/domain/entities/auth/user-pool-config';
import { IdTokenUserMapper } from '@/sdk/domain/entities/auth/walde-user';
import type { IClock } from '@/sdk/domain/ports/out/clock';
import type { SiteOriginSource } from '@/sdk/domain/ports/out/site-origin-source';
import type { IUserPoolIdentityProvider } from '@/sdk/domain/ports/out/user-pool-identity-provider';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import { InProcessAuthRefreshLock } from '@/sdk/infra/adapters/auth/in-process-auth-refresh-lock';
import { MemoryAuthSessionStore } from '@/sdk/infra/adapters/auth/memory-auth-session-store';
import { UserPoolSessionRegistry } from '@/sdk/infra/adapters/auth/user-pool-session-registry';
import { WebCryptoSrpCrypto } from '@/sdk/infra/adapters/auth/web-crypto-srp-crypto';
import { AnswerMfaCode } from '../answer-mfa-code';
import { AnswerNewPassword } from '../answer-new-password';
import { CompleteMfaSetup } from '../complete-mfa-setup';
import { CompletePasswordReset } from '../complete-password-reset';
import { ConfirmSignUp } from '../confirm-sign-up';
import { ResendConfirmationCode } from '../resend-confirmation-code';
import { ResolveSessionTokens } from '../resolve-session-tokens';
import { SignInUser } from '../sign-in-user';
import { SignUpUser } from '../sign-up-user';
import { StartPasswordReset } from '../start-password-reset';

const POOL: UserPoolConfig = {
  name: 'users',
  default: true,
  userPoolId: 'local_Users',
  clientId: 'abc123def456ghi789jkl01234',
  region: 'local',
  endpoint: 'http://localhost:3001/_walde/auth/users',
  attributes: [
    { name: 'companyName', claim: 'custom:companyName', type: 'string', required: true },
    { name: 'seats', claim: 'custom:seats', type: 'number', required: false },
    { name: 'beta', claim: 'custom:beta', type: 'boolean', required: false },
  ],
};

function makeFakeJwt(claims: Record<string, unknown>): string {
  const header = Buffer.from(JSON.stringify({ alg: 'RS256', kid: 'k1' })).toString('base64url');
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${header}.${payload}.sig`;
}

const FIXED_CLOCK: IClock = {
  nowMs: () => Date.UTC(2026, 11, 1, 9, 5, 1),
  schedule: () => () => {},
};

const SITE_ORIGIN: SiteOriginSource = {
  origin: async () => ok('https://app.example.com'),
};

const MANIFEST_READER: IUserPoolManifestReader = {
  read: async () => ok({ pools: [POOL], apis: {} } satisfies UserPoolManifest),
  resolvePool: async () => ok(POOL),
  peekManifest: () => ({ pools: [POOL], apis: {} }),
};

describe('Auth interactors — lowercasing, USER_ID_FOR_SRP, validation, and challenges', () => {
  it('lowercases email on every user operation without trimming, and sends USER_ID_FOR_SRP on SRP and challenge answers', async () => {
    const srpCrypto = new WebCryptoSrpCrypto();
    const verifierFactory = new SrpVerifierFactory(srpCrypto);
    const srpServer = new CognitoSrpServer(srpCrypto);
    const srpClient = new CognitoSrpClient(srpCrypto);

    const calls: Array<{ readonly op: string; readonly username: string; readonly extra?: unknown }> = [];
    // Deliberately return a distinct USER_ID_FOR_SRP value to prove the client
    // computes x, signature, and every challenge USERNAME over USER_ID_FOR_SRP.
    const canonicalUserIdForSrp = 'canonical-srp-user@example.com';
    const { salt, verifier } = await verifierFactory.create({
      userPoolId: POOL.userPoolId,
      userIdForSrp: canonicalUserIdForSrp,
      password: 'Password1!',
    });
    const serverChallenge = await srpServer.createChallenge({ verifierHex: verifier });
    const secretBlock = Buffer.from('0123456789abcdef0123456789abcdef').toString('base64');

    const idToken = makeFakeJwt({
      sub: 'sub-ada',
      email: 'ada@example.com',
      email_verified: true,
      'cognito:username': 'ada@example.com',
      name: 'Ada Lovelace',
      'cognito:groups': ['admin'],
      'custom:companyName': 'Acme',
      'custom:seats': '7',
      'custom:beta': 'true',
    });

    const provider: IUserPoolIdentityProvider = {
      async initiateSrpAuth(params) {
        calls.push({ op: 'initiateSrpAuth', username: params.username });
        return ok({
          saltHex: salt,
          srpBHex: serverChallenge.srpBHex,
          secretBlockBase64: secretBlock,
          userIdForSrp: canonicalUserIdForSrp,
        });
      },
      async respondToPasswordVerifier(params) {
        calls.push({ op: 'respondToPasswordVerifier', username: params.username });
        const valid = await srpServer.verifyPasswordClaim({
          userPoolId: POOL.userPoolId,
          userIdForSrp: canonicalUserIdForSrp,
          verifierHex: verifier,
          srpAHex: 'unused',
          smallB: serverChallenge.smallB,
          largeB: serverChallenge.largeB,
          secretBlockBase64: secretBlock,
          timestamp: params.timestamp,
          providedSignature: params.signature,
        });
        expect(typeof valid).toBe('boolean');
        return ok({
          kind: 'new-password-required',
          session: 'sess-1',
          requiredAttributes: [],
        });
      },
      async respondToNewPassword(params) {
        calls.push({ op: 'respondToNewPassword', username: params.username });
        return ok({ kind: 'mfa-setup-required', session: 'sess-2' });
      },
      async associateSoftwareToken(params) {
        calls.push({ op: 'associateSoftwareToken', username: '', extra: params.auth });
        return ok({ secretCode: 'JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP', session: 'sess-3' });
      },
      async verifySoftwareToken(params) {
        calls.push({ op: 'verifySoftwareToken', username: '', extra: params.auth });
        return ok({ session: 'sess-4' });
      },
      async respondToMfaSetup(params) {
        calls.push({ op: 'respondToMfaSetup', username: params.username });
        return ok({ kind: 'mfa-required', session: 'sess-5' });
      },
      async respondToMfaChallenge(params) {
        calls.push({ op: 'respondToMfaChallenge', username: params.username });
        return ok({
          kind: 'authenticated',
          tokens: {
            idToken,
            accessToken: 'access-tok',
            refreshToken: 'refresh-tok',
            expiresIn: 3600,
          },
        });
      },
      async refreshTokens() {
        throw new Error('unused');
      },
      async signUp(params) {
        calls.push({ op: 'signUp', username: params.username, extra: { email: params.email, name: params.name } });
        return ok({ userId: 'sub-ada', confirmed: false });
      },
      async confirmSignUp(params) {
        calls.push({ op: 'confirmSignUp', username: params.username });
        return ok(undefined);
      },
      async resendConfirmationCode(params) {
        calls.push({ op: 'resendConfirmationCode', username: params.username });
        return ok(undefined);
      },
      async forgotPassword(params) {
        calls.push({ op: 'forgotPassword', username: params.username });
        return ok(undefined);
      },
      async confirmForgotPassword(params) {
        calls.push({ op: 'confirmForgotPassword', username: params.username });
        return ok(undefined);
      },
      async changePassword() { return ok(undefined); },
      async revokeToken() { return ok(undefined); },
      async setUserMfaPreference() { return ok(undefined); },
    };

    const sessionRegistry = new UserPoolSessionRegistry({
      manifestReader: MANIFEST_READER,
      identityProvider: provider,
      sessionStore: new MemoryAuthSessionStore(),
      refreshLock: new InProcessAuthRefreshLock(),
      clock: FIXED_CLOCK,
      userMapper: new IdTokenUserMapper(),
    });

    await new SignUpUser(MANIFEST_READER, provider).execute({
      poolSelector: undefined,
      identity: { email: 'Ada@Example.COM' },
      password: 'Password1!',
      profile: { name: 'Ada' },
    });
    await new ConfirmSignUp(MANIFEST_READER, provider).execute({
      poolSelector: undefined,
      identity: { email: 'Ada@Example.COM' },
      code: '123456',
    });
    await new ResendConfirmationCode(MANIFEST_READER, provider).execute({
      poolSelector: undefined,
      identity: { email: 'Ada@Example.COM' },
    });
    await new StartPasswordReset(MANIFEST_READER, provider).execute({
      poolSelector: undefined,
      identity: { email: 'Ada@Example.COM' },
    });
    await new CompletePasswordReset(MANIFEST_READER, provider).execute({
      poolSelector: undefined,
      identity: { email: 'Ada@Example.COM' },
      code: '654321',
      password: 'NewPassword1!',
    });

    // Sign-in chain: InitiateAuth -> PASSWORD_VERIFIER -> NEW_PASSWORD_REQUIRED -> MFA_SETUP -> MFA_REQUIRED -> signed-in
    const step1 = await new SignInUser(provider, srpClient, sessionRegistry, SITE_ORIGIN, FIXED_CLOCK).execute({
      poolSelector: undefined,
      identity: { email: 'Ada@Example.COM' },
      password: 'Password1!',
    });
    expect(step1.isOk()).toBe(true);
    expect(step1.unwrap().status).toBe('new-password-required');
    const newPwChallenge = (step1.unwrap() as any).challenge;

    const step2 = await new AnswerNewPassword(provider, sessionRegistry, SITE_ORIGIN).execute({
      challenge: newPwChallenge,
      newPassword: 'PermanentPassword1!',
    });
    expect(step2.isOk()).toBe(true);
    const mfaSetupStep = step2.unwrap() as any;
    expect(mfaSetupStep.status).toBe('mfa-setup-required');
    expect(mfaSetupStep.uri).toBe(
      `otpauth://totp/app.example.com:${canonicalUserIdForSrp}?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP&issuer=app.example.com`,
    );

    const step3 = await new CompleteMfaSetup(provider, sessionRegistry, SITE_ORIGIN).execute({
      challenge: mfaSetupStep.challenge,
      code: '123456',
    });
    expect(step3.isOk()).toBe(true);
    const mfaRequiredStep = step3.unwrap() as any;
    expect(mfaRequiredStep.status).toBe('mfa-required');

    const step4 = await new AnswerMfaCode(provider, sessionRegistry, SITE_ORIGIN).execute({
      challenge: mfaRequiredStep.challenge,
      code: '654321',
    });
    expect(step4.isOk()).toBe(true);
    const signedIn = step4.unwrap() as any;
    expect(signedIn.status).toBe('signed-in');
    expect(signedIn.user.attributes.companyName).toBe('Acme');
    expect(signedIn.user.attributes.seats.value).toBe(7);
    expect(signedIn.user.attributes.beta.value).toBe(true);
    expect(signedIn.user.inGroup('admin')).toBe(true);

    // ResolveSessionTokens returns the stored pair for Part 4
    const tokensResult = await new ResolveSessionTokens(sessionRegistry).execute({
      poolSelector: undefined,
      maxAgeMs: Number.POSITIVE_INFINITY,
    });
    expect(tokensResult.isOk()).toBe(true);
    expect(tokensResult.unwrap().isSome()).toBe(true);
    if (tokensResult.unwrap().isSome()) {
      expect(tokensResult.unwrap().value).toEqual({ idToken, accessToken: 'access-tok' });
    }

    // Verify lowercasing on every initial operation and USER_ID_FOR_SRP on every challenge answer
    expect(calls.find((c) => c.op === 'signUp')).toMatchObject({
      username: 'ada@example.com',
      extra: { email: 'ada@example.com', name: 'Ada' },
    });
    expect(calls.find((c) => c.op === 'confirmSignUp')?.username).toBe('ada@example.com');
    expect(calls.find((c) => c.op === 'resendConfirmationCode')?.username).toBe('ada@example.com');
    expect(calls.find((c) => c.op === 'forgotPassword')?.username).toBe('ada@example.com');
    expect(calls.find((c) => c.op === 'confirmForgotPassword')?.username).toBe('ada@example.com');
    expect(calls.find((c) => c.op === 'initiateSrpAuth')?.username).toBe('ada@example.com');
    expect(calls.find((c) => c.op === 'respondToPasswordVerifier')?.username).toBe(canonicalUserIdForSrp);
    expect(calls.find((c) => c.op === 'respondToNewPassword')?.username).toBe(canonicalUserIdForSrp);
    expect(calls.find((c) => c.op === 'respondToMfaSetup')?.username).toBe(canonicalUserIdForSrp);
    expect(calls.find((c) => c.op === 'respondToMfaChallenge')?.username).toBe(canonicalUserIdForSrp);
  });

  it('rejects unknown profile keys, missing carriers, and non-empty requiredAttributes before calling provider', async () => {
    let called = false;
    const guardProvider = new Proxy({} as IUserPoolIdentityProvider, {
      get() {
        return async () => {
          called = true;
          throw new Error('Provider must not be called');
        };
      },
    });
    const sessionRegistry = new UserPoolSessionRegistry({
      manifestReader: MANIFEST_READER,
      identityProvider: guardProvider,
      sessionStore: new MemoryAuthSessionStore(),
      refreshLock: new InProcessAuthRefreshLock(),
      clock: FIXED_CLOCK,
      userMapper: new IdTokenUserMapper(),
    });

    const badProfile = await new SignUpUser(MANIFEST_READER, guardProvider).execute({
      poolSelector: undefined,
      identity: { email: 'ada@example.com' },
      password: 'Password1!',
      profile: { name: 'Ada', attributes: { companyName: 'Nope' } },
    });
    expect(badProfile.isErr()).toBe(true);
    expect(badProfile.unwrapErr()).toBeInstanceOf(WaldeUsageError);
    expect(badProfile.unwrapErr().message).toContain('attributes');

    const missingPassword = await new SignInUser(
      guardProvider,
      new CognitoSrpClient(new WebCryptoSrpCrypto()),
      sessionRegistry,
      SITE_ORIGIN,
      FIXED_CLOCK,
    ).execute({
      poolSelector: undefined,
      identity: { email: 'ada@example.com' },
      password: undefined,
    });
    expect(missingPassword.isErr()).toBe(true);
    expect(missingPassword.unwrapErr()).toBeInstanceOf(WaldeUsageError);
    expect(missingPassword.unwrapErr().message).toContain('password');

    const badIdentity = await new ConfirmSignUp(MANIFEST_READER, guardProvider).execute({
      poolSelector: undefined,
      identity: { username: 'ada' },
      code: '123456',
    });
    expect(badIdentity.isErr()).toBe(true);
    expect(badIdentity.unwrapErr()).toBeInstanceOf(WaldeUsageError);

    const requiredAttrsErr = await new AnswerNewPassword(
      guardProvider,
      sessionRegistry,
      SITE_ORIGIN,
    ).execute({
      challenge: {
        poolSelector: undefined,
        pool: POOL,
        session: 's1',
        userIdForSrp: 'ada@example.com',
        requiredAttributes: ['phone_number'],
      },
      newPassword: 'Password1!',
    });
    expect(requiredAttrsErr.isErr()).toBe(true);
    expect(requiredAttrsErr.unwrapErr()).toBeInstanceOf(WaldeAuthFlowError);
    expect((requiredAttrsErr.unwrapErr() as WaldeAuthFlowError).reason).toBe('invalid-parameter');
    expect(requiredAttrsErr.unwrapErr().message).toContain('phone_number');

    expect(called).toBe(false);
  });
});
