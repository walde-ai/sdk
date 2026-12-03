import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { ProfileRepository } from '@/sdk/domain/ports/out/profile-repository';
import { TenantProfile, UserProfile, ProfileOperationAuthor } from '@/sdk/domain/entities/profile';

/**
 * The HTTP profile repository (spec
 * issues/2026-10-25-agent-session-context): one
 * `POST /v1/profile-operations` call per operation, the op and the data
 * carried in the body. The set ops additionally carry the agent caller's
 * `author` at the body's top level when supplied — the run-token
 * self-identification the server's author stamping requires (the share
 * create's author shape).
 */
export class HttpProfileRepository implements ProfileRepository {
  private static readonly ENDPOINT = '/v1/profile-operations';

  constructor(private readonly apiClient: ApiClient) {}

  async getTenantProfile(): Promise<TenantProfile> {
    const data = await this.apiClient.post<{ description: string }>(HttpProfileRepository.ENDPOINT, {
      op: 'tenant-get',
      data: {},
    });
    return { description: data.description };
  }

  async setTenantProfile(input: { description: string; author?: ProfileOperationAuthor }): Promise<TenantProfile> {
    const data = await this.apiClient.post<{ description: string }>(HttpProfileRepository.ENDPOINT, {
      op: 'tenant-set',
      data: { description: input.description },
      ...(input.author !== undefined ? { author: input.author } : {}),
    });
    return { description: data.description };
  }

  async getUserProfile(): Promise<UserProfile> {
    const data = await this.apiClient.post<{ email: string; profile: Omit<UserProfile, 'email'> }>(
      HttpProfileRepository.ENDPOINT,
      { op: 'user-get', data: {} },
    );
    return { email: data.email, ...data.profile };
  }

  async setUserProfile(input: {
    firstName: string;
    lastName: string;
    language: string;
    description: string;
    author?: ProfileOperationAuthor;
  }): Promise<UserProfile> {
    const data = await this.apiClient.post<{ email: string; profile: Omit<UserProfile, 'email'> }>(
      HttpProfileRepository.ENDPOINT,
      {
        op: 'user-set',
        data: {
          firstName: input.firstName,
          lastName: input.lastName,
          language: input.language,
          description: input.description,
        },
        ...(input.author !== undefined ? { author: input.author } : {}),
      },
    );
    return { email: data.email, ...data.profile };
  }
}
