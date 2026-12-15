import { Result, err, ok } from '@/std';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type {
  SetSiteEnvironmentValueInput,
  SiteEnvironmentRepository,
} from '@/sdk/domain/ports/out/site-environment-repository';

export class SetSiteEnvironmentValue {
  constructor(private readonly repo: SiteEnvironmentRepository) {}

  async execute(input: SetSiteEnvironmentValueInput): Promise<Result<SiteEnvironment, string>> {
    try {
      const environment = await this.repo.setValue(input);
      return ok(environment);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
