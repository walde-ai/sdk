import { Future, Result, err } from '@/std';
import { Site } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { SiteRepository } from '@/sdk/domain/ports/out/site-repository';
import { ListSites } from '@/sdk/domain/interactors/list-sites';
import { CreateSite } from '@/sdk/domain/interactors/create-site';
import { WaldeConfigurationError } from '@/sdk/domain/errors';

type SitesOperation = 'list' | 'create';

/**
 * The value a resolving BrowserSitesFuture can settle with: the site
 * collection for `list`, the single created site for `create`.
 */
type BrowserSitesFutureValue = Site[] | Site;

/**
 * Browser-safe site collection future. Mirrors the node `SitesFuture`
 * surface (list, create) without returning the node `SiteFuture` from
 * `create` — its contents/UI/asset futures are not browser-safe — so
 * both operations stay plain HTTP over the site repository.
 */
export class BrowserSitesFuture<T extends BrowserSitesFutureValue = Site[]> extends Future<T, never> {
  private operation: SitesOperation | null = null;
  private createParams?: { name: string; region: string; defaultLocale?: Locale };

  constructor(private readonly sitesRepo: SiteRepository) {
    super({ parent: undefined as never });
  }

  list(): BrowserSitesFuture<Site[]> {
    const future = new BrowserSitesFuture<Site[]>(this.sitesRepo);
    future.operation = 'list';
    return future;
  }

  /**
   * Creates a site. `defaultLocale` is optional: omitted, the site is
   * created without a declared primary language.
   */
  create(params: { name: string; region: string; defaultLocale?: Locale }): BrowserSitesFuture<Site> {
    const future = new BrowserSitesFuture<Site>(this.sitesRepo);
    future.operation = 'create';
    future.createParams = params;
    return future;
  }

  async resolve(): Promise<Result<T, string>> {
    return (await this.resolveUntyped()) as Result<T, string>;
  }

  private async resolveUntyped(): Promise<Result<BrowserSitesFutureValue, string>> {
    if (!this.operation) {
      return err('No operation specified');
    }

    if (this.operation === 'list') {
      return await new ListSites(this.sitesRepo).execute();
    }

    if (this.operation === 'create') {
      if (!this.createParams) {
        return err('Create params required');
      }
      return await new CreateSite(this.sitesRepo).execute(
        this.createParams.name,
        this.createParams.region,
        this.createParams.defaultLocale,
      );
    }

    const _: never = this.operation;
    throw new WaldeConfigurationError(`Unsupported sites operation in browser: ${_ as string}`);
  }
}
