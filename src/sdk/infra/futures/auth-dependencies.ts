import type { AnswerMfaCode } from '@/sdk/domain/interactors/auth/answer-mfa-code';
import type { AnswerNewPassword } from '@/sdk/domain/interactors/auth/answer-new-password';
import type { ChangeSessionPassword } from '@/sdk/domain/interactors/auth/change-session-password';
import type { CompleteMfaSetup } from '@/sdk/domain/interactors/auth/complete-mfa-setup';
import type { CompletePasswordReset } from '@/sdk/domain/interactors/auth/complete-password-reset';
import type { CompleteGoogleSignIn } from '@/sdk/domain/interactors/auth/complete-google-sign-in';
import type { ConfirmSignUp } from '@/sdk/domain/interactors/auth/confirm-sign-up';
import type { DisableSessionMfa } from '@/sdk/domain/interactors/auth/disable-session-mfa';
import type { EnableSessionMfa } from '@/sdk/domain/interactors/auth/enable-session-mfa';
import type { ResendConfirmationCode } from '@/sdk/domain/interactors/auth/resend-confirmation-code';
import type { ResolveSessionTokens } from '@/sdk/domain/interactors/auth/resolve-session-tokens';
import type { ResolveSessionUser } from '@/sdk/domain/interactors/auth/resolve-session-user';
import type { SignInUser } from '@/sdk/domain/interactors/auth/sign-in-user';
import type { SignOutSession } from '@/sdk/domain/interactors/auth/sign-out-session';
import type { SignUpUser } from '@/sdk/domain/interactors/auth/sign-up-user';
import type { StartGoogleSignIn } from '@/sdk/domain/interactors/auth/start-google-sign-in';
import type { StartPasswordReset } from '@/sdk/domain/interactors/auth/start-password-reset';
import type { StartSessionMfaSetup } from '@/sdk/domain/interactors/auth/start-session-mfa-setup';
import type { IUserPoolManifestReader } from '@/sdk/domain/ports/out/user-pool-manifest-reader';
import type { IUserPoolSessionRegistry } from '@/sdk/domain/ports/out/user-pool-session';

/**
 * Dependency graph built once per `WaldeFuture` by `WaldeFactory` for all
 * frontend user-pool authentication flows and for Part 4's token attachment.
 */
export interface AuthDependencies {
  readonly manifestReader: IUserPoolManifestReader;
  readonly sessionRegistry: IUserPoolSessionRegistry;
  readonly signUpUser: SignUpUser;
  readonly confirmSignUp: ConfirmSignUp;
  readonly resendConfirmationCode: ResendConfirmationCode;
  readonly signInUser: SignInUser;
  readonly answerNewPassword: AnswerNewPassword;
  readonly answerMfaCode: AnswerMfaCode;
  readonly completeMfaSetup: CompleteMfaSetup;
  readonly startPasswordReset: StartPasswordReset;
  readonly completePasswordReset: CompletePasswordReset;
  readonly resolveSessionUser: ResolveSessionUser;
  readonly resolveSessionTokens: ResolveSessionTokens;
  readonly changeSessionPassword: ChangeSessionPassword;
  readonly signOutSession: SignOutSession;
  readonly startSessionMfaSetup: StartSessionMfaSetup;
  readonly enableSessionMfa: EnableSessionMfa;
  readonly disableSessionMfa: DisableSessionMfa;
  readonly startGoogleSignIn: StartGoogleSignIn;
  readonly completeGoogleSignIn: CompleteGoogleSignIn;
}
