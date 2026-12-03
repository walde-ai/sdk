/** The tenant's profile — the stored description. */
export interface TenantProfile {
  readonly description: string;
}

/** The conversation opener's profile: the four registry fields plus the email. */
export interface UserProfile {
  readonly email: string;
  readonly firstName: string;
  readonly lastName: string;
  readonly language: string;
  readonly description: string;
}

/** The flat boot-time aggregate `GET /v1/session-context` answers. */
export interface SessionContext {
  readonly tenantDescription: string;
  readonly openerEmail: string;
  readonly user: {
    readonly firstName: string;
    readonly lastName: string;
    readonly language: string;
    readonly description: string;
  };
}

/** The agent caller's self-identification a set op carries (run-token callers). */
export interface ProfileOperationAuthor {
  readonly name: string;
}
