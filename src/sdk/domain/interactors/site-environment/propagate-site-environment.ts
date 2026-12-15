import { Result, err, ok } from '@/std';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';

export class PropagateSiteEnvironment {
  constructor(private readonly repo: SiteEnvironmentRepository) {}

  async execute(siteId: string): Promise<Result<SiteEnvironment, string>> {
    try {
      const environment = await this.repo.propagate(siteId);
      return ok(environment);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
