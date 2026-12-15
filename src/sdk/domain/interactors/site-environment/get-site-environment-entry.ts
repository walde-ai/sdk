import { Result, err, ok } from '@/std';
import type { SiteEnvironmentSecret, SiteEnvironmentVariable } from '@/sdk/domain/entities/site-environment';
import type { SiteEnvironmentRepository } from '@/sdk/domain/ports/out/site-environment-repository';

export class GetSiteEnvironmentVariable {
  constructor(private readonly repo: SiteEnvironmentRepository) {}

  async execute(input: { readonly siteId: string; readonly name: string }): Promise<Result<SiteEnvironmentVariable, string>> {
    try {
      const environment = await this.repo.get(input.siteId);
      const entry = environment.entries.find((item) => item.name === input.name && item.kind === 'variable');
      if (entry === undefined || entry.kind !== 'variable') {
        return err(`Variable "${input.name}" is not declared on site "${input.siteId}".`);
      }
      return ok(entry);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}

export class GetSiteEnvironmentSecret {
  constructor(private readonly repo: SiteEnvironmentRepository) {}

  async execute(input: { readonly siteId: string; readonly name: string }): Promise<Result<SiteEnvironmentSecret, string>> {
    try {
      const environment = await this.repo.get(input.siteId);
      const entry = environment.entries.find((item) => item.name === input.name && item.kind === 'secret');
      if (entry === undefined || entry.kind !== 'secret') {
        return err(`Secret "${input.name}" is not declared on site "${input.siteId}".`);
      }
      return ok(entry);
    } catch (error) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
