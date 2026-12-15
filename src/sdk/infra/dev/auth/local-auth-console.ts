/**
 * Emits the local auth console lines to standard output (which `walde dev`
 * prefixes with `[api] `). Never logs passwords, tokens, or SRP secrets.
 */
export class LocalAuthConsole {
  printVerificationCode(params: {
    readonly pool: string;
    readonly email: string;
    readonly code: string;
  }): void {
    console.log(
      `Local auth (${params.pool}): verification code for ${params.email} is ${params.code}`,
    );
  }

  printPasswordResetCode(params: {
    readonly pool: string;
    readonly email: string;
    readonly code: string;
  }): void {
    console.log(
      `Local auth (${params.pool}): password reset code for ${params.email} is ${params.code}`,
    );
  }

  logRequest(params: {
    readonly pathname: string;
    readonly operation: string;
    readonly statusCode: number;
  }): void {
    console.log(`${params.pathname} ${params.operation} -> ${params.statusCode}`);
  }
}
