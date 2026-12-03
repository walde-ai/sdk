import { describe, it, expect } from 'vitest';

import { Site, SiteState } from '@/sdk/domain/entities/site';
import { toSiteDto, fromSiteDto, type SiteDto } from '@/sdk/domain/entities/site-dto';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import { none, some, type Option } from '@/std';

function makeSite(defaultLocale: Option<Locale> = none()): Site {
  return new Site('site-1', 'Bonanno', SiteState.UPDATED, 'eu-central-1', some('https://abc.cloudfront.net'), [], '2025-01-01T00:00:00.000Z', defaultLocale);
}

describe('SiteDto defaultLocale codec', () => {
  it('encodes a declared language as the some variant and decodes it back', () => {
    const dto = toSiteDto(makeSite(some('it-it')));
    expect(dto.defaultLocale).toEqual({ kind: 'some', value: 'it-it' });

    const decoded = fromSiteDto(dto);
    expect(decoded.defaultLocale.isSome()).toBe(true);
    if (decoded.defaultLocale.isSome()) {
      expect(decoded.defaultLocale.value).toBe('it-it');
    }
    expect(decoded.url.isSome()).toBe(true);
  });

  it('encodes an undeclared site as the none variant', () => {
    const dto = toSiteDto(makeSite());
    expect(dto.defaultLocale).toEqual({ kind: 'none' });
    expect(fromSiteDto(dto).defaultLocale.isNone()).toBe(true);
  });

  it('decodes an entry the worker cached before the field existed as not declared', () => {
    const legacy = toSiteDto(makeSite()) as Partial<SiteDto>;
    delete legacy.defaultLocale;

    const decoded = fromSiteDto(legacy as SiteDto);
    expect(decoded.defaultLocale.isNone()).toBe(true);
    expect(decoded.id).toBe('site-1');
  });

  it('decodes a some value outside the catalogue as not declared', () => {
    const decoded = fromSiteDto({ ...toSiteDto(makeSite()), defaultLocale: { kind: 'some', value: 'xx-xx' as never } });
    expect(decoded.defaultLocale.isNone()).toBe(true);
  });

  it('structured-clones losslessly', () => {
    const cloned: unknown = structuredClone(toSiteDto(makeSite(some('it-it'))));
    expect(fromSiteDto(cloned as SiteDto).defaultLocale.isSome()).toBe(true);
  });
});
