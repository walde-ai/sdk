import { TenantProfile, UserProfile, ProfileOperationAuthor } from '@/sdk/domain/entities/profile';

/**
 * The profile operations repository (spec
 * issues/2026-10-25-agent-session-context): one `POST /v1/profile-operations`
 * call per operation — `tenant-set`, `tenant-get`, `user-set`, `user-get` —
 * the op-dispatched write surface the nested scope futures ride. Both set
 * ops are full replaces; the `author` is the agent caller's
 * self-identification, required for run-token callers.
 */
export interface ProfileRepository {
  getTenantProfile(): Promise<TenantProfile>;
  setTenantProfile(input: { description: string; author?: ProfileOperationAuthor }): Promise<TenantProfile>;
  getUserProfile(): Promise<UserProfile>;
  setUserProfile(input: {
    firstName: string;
    lastName: string;
    language: string;
    description: string;
    author?: ProfileOperationAuthor;
  }): Promise<UserProfile>;
}
