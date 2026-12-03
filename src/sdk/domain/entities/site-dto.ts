import { type Option, some, none } from '@/std';
import { Site, SiteState, CustomDomain, CustomDomainStatus } from './site';
import { type Locale, isLocale } from './locale-catalogue';

/**
 * The plain wire shape of a site's `url` option: a discriminated union that
 * structured-clones losslessly, unlike `Some`/`None` (whose classes carry
 * methods). This is the one field of the site record that cannot cross a
 * mediation boundary as-is.
 */
export type SiteUrlDto = { kind: 'some'; value: string } | { kind: 'none' };

/**
 * The plain wire shape of a site's `defaultLocale` option — the same
 * two-variant shape as the URL option, for the same reason.
 */
export type SiteLocaleDto = { kind: 'some'; value: Locale } | { kind: 'none' };

/**
 * The `sites.get` command's wire value: the site record with the `url` and
 * `defaultLocale` options encoded as plain discriminated unions.
 * Everything else on the record (enums, domain arrays) is plain data already.
 */
export interface SiteDto {
  id: string;
  name: string;
  state: SiteState;
  region?: string;
  url: SiteUrlDto;
  customDomains: CustomDomain[];
  createdAt: string | null;
  defaultLocale: SiteLocaleDto;
}

/**
 * Encodes a real `Site` entity into its structured-clone-safe DTO. Used by
 * the mediation host (the worker's hydrated future) before serialization.
 */
export function toSiteDto(site: Site): SiteDto {
  return {
    id: site.id,
    name: site.name,
    state: site.state,
    region: site.region,
    url: site.url.isSome() ? { kind: 'some', value: site.url.value } : { kind: 'none' },
    customDomains: site.customDomains,
    createdAt: site.createdAt,
    defaultLocale: site.defaultLocale.isSome() ? { kind: 'some', value: site.defaultLocale.value } : { kind: 'none' },
  };
}

function decodeState(state: SiteState): SiteState {
  if (Object.values(SiteState).includes(state)) {
    return state;
  }
  throw new Error(`Unknown site state in mediated site record: ${String(state)}`);
}

function decodeDomainStatus(status: CustomDomainStatus): CustomDomainStatus {
  if (Object.values(CustomDomainStatus).includes(status)) {
    return status;
  }
  throw new Error(`Unknown custom domain status in mediated site record: ${String(status)}`);
}

/**
 * Decodes the mediated `defaultLocale` field. An entry the worker cached
 * before the field existed carries none at all, so an absent field decodes
 * as "not declared" rather than failing the read; a present `some` whose
 * value left the catalogue decodes the same way.
 */
function decodeDefaultLocale(dto: SiteLocaleDto | undefined): Option<Locale> {
  if (dto !== undefined && dto.kind === 'some' && isLocale(dto.value)) {
    return some(dto.value);
  }
  return none();
}

/**
 * Decodes a mediated `SiteDto` back into a real `Site` with real `Option`
 * fields, so callers on both sides of the mediation boundary keep working
 * with entities.
 */
export function fromSiteDto(dto: SiteDto): Site {
  const url: Option<string> = dto.url.kind === 'some' ? some(dto.url.value) : none();
  return new Site(
    dto.id,
    dto.name,
    decodeState(dto.state),
    dto.region,
    url,
    dto.customDomains.map((domain) => ({
      domain: domain.domain,
      status: decodeDomainStatus(domain.status),
      requiredDnsEntries: domain.requiredDnsEntries,
    })),
    dto.createdAt,
    decodeDefaultLocale(dto.defaultLocale),
  );
}
