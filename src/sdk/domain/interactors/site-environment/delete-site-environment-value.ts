import { Result, err, ok } from '@/std';
import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type {
  DeleteSiteEnvironmentValueInput,
  SiteEnvironmentRepository,
} from '@/sdk/domain/ports/out/site-environment-repository';

export class DeleteSiteEnvironmentValue {
  constructor(private readonly repo: SiteEnvironmentRepository) {}

  async execute(input: DeleteSiteEnvironmentValueInput): Promise<Result<SiteEnvironment, string>> {
    try {
      const environment = await this.repo.deleteValue(input);
      return ok(environment);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
