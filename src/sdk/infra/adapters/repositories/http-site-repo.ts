import { SiteRepository, CertificateAssociationsResult, CertificateAssociation } from '@/sdk/domain/ports/out/site-repository';
import { Site, SiteState, CustomDomain } from '@/sdk/domain/entities';
import { type Locale, isLocale } from '@/sdk/domain/entities/locale-catalogue';
import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';
import { ApiClient } from '@/sdk/infra/adapters/api-client';
import { type Option, some, none } from '@/std';

interface SiteListResponse {
  sites: SiteApiData[];
}

interface SiteUserPoolsListResponse {
  userPools: SiteUserPool[];
}

interface SiteApiData {
  id: string;
  name: string;
  state: SiteState;
  region?: string;
  url: string | null;
  customDomains?: CustomDomain[];
  createdAt?: string | null;
  /** A catalogue code, or `null`/absent when the site declared no language. */
  defaultLocale?: string | null;
}

interface AssociateCertificatesApiResponse extends SiteApiData {
  certificateAssociations: Record<string, CertificateAssociation>;
}

export class HttpSiteRepository implements SiteRepository {
  private static readonly BASE_PATH = '/v1/sites';

  public constructor(private readonly apiClient: ApiClient) {}

  public async getAll(): Promise<Site[]> {
    const response = await this.apiClient.get<SiteListResponse>(HttpSiteRepository.BASE_PATH);
    const sites = response.sites;
    return sites.map((siteData: SiteApiData) => {
      return this.mapSiteData(siteData);
    });
  }

  public async get(siteId: string): Promise<Site> {
    const siteData = await this.apiClient.get<SiteApiData>(`${HttpSiteRepository.BASE_PATH}/${siteId}`);
    return this.mapSiteData(siteData);
  }

  public async save(site: Site): Promise<Site> {
    const payload: Record<string, unknown> = {
      state: site.state
    };

    if (site.state !== SiteState.DELETE_REQUESTED) {
      payload.name = site.name;
    }

    if (site.region !== undefined) {
      payload.region = site.region;
    }

    // The primary language is sent on creation only: the update endpoint
    // (the reprovision) is not a write path for the field, and the server
    // keeps the stored value whatever the body says.
    if (site.id === '' && site.defaultLocale.isSome()) {
      payload.defaultLocale = site.defaultLocale.value;
    }

    const path = site.id ? `${HttpSiteRepository.BASE_PATH}/${site.id}` : HttpSiteRepository.BASE_PATH;
    const siteData = await this.apiClient.post<SiteApiData>(path, payload);
    return this.mapSiteData(siteData);
  }

  public async addCustomDomain(siteId: string, domain: string): Promise<Site> {
    const siteData = await this.apiClient.post<SiteApiData>(
      `${HttpSiteRepository.BASE_PATH}/${siteId}/add-custom-domain`,
      { domain }
    );
    return this.mapSiteData(siteData);
  }

  public async associateCertificates(siteId: string): Promise<CertificateAssociationsResult> {
    const responseData = await this.apiClient.post<AssociateCertificatesApiResponse>(
      `${HttpSiteRepository.BASE_PATH}/${siteId}/associate-certificates`,
      {}
    );
    return {
      site: this.mapSiteData(responseData),
      certificateAssociations: responseData.certificateAssociations,
    };
  }

  public async setDefaultLocale(siteId: string, locale: Locale): Promise<Site> {
    const siteData = await this.apiClient.post<SiteApiData>(
      `${HttpSiteRepository.BASE_PATH}/${siteId}/default-locale`,
      { locale }
    );
    return this.mapSiteData(siteData);
  }

  public async listUserPools(siteId: string): Promise<SiteUserPool[]> {
    const response = await this.apiClient.get<SiteUserPoolsListResponse>(
      `${HttpSiteRepository.BASE_PATH}/${siteId}/user-pools`
    );
    return [...(response.userPools ?? [])].sort((left, right) => left.name.localeCompare(right.name));
  }

  /**
   * The wire `defaultLocale`: `null` or absent maps to "not declared"; a
   * code maps to a declared language. A value outside the catalogue is read
   * as not declared rather than failing the whole site read — the server
   * validates on write, so this only guards a future catalogue change.
   */
  private mapDefaultLocale(siteData: SiteApiData): Option<Locale> {
    if (isLocale(siteData.defaultLocale)) {
      return some(siteData.defaultLocale);
    }
    return none();
  }

  private mapSiteData(siteData: SiteApiData): Site {
    const url: Option<string> = siteData.url ? some(siteData.url) : none();
    return new Site(
      siteData.id,
      siteData.name,
      siteData.state,
      siteData.region,
      url,
      siteData.customDomains ?? [],
      siteData.createdAt ?? null,
      this.mapDefaultLocale(siteData)
    );
  }
}
