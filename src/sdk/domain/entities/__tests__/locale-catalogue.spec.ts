import { describe, it, expect } from 'vitest';

import { LOCALE_CATALOGUE, LOCALE_CODES, isLocale, localeLabel, findLocaleEntry } from '@/sdk/domain/entities/locale-catalogue';

/** The hub picker's historical order: the first 35 codes must stay in this exact order. */
const HUB_PICKER_ORDER = [
  'en-us', 'fr-fr', 'de-de', 'it-it', 'es-es', 'pt-br', 'pt-pt', 'nl-nl', 'pl-pl', 'ru-ru',
  'zh-cn', 'zh-tw', 'ja-jp', 'ko-kr', 'ar-sa', 'hi-in', 'sv-se', 'da-dk', 'nb-no', 'fi-fi',
  'cs-cz', 'sk-sk', 'hu-hu', 'ro-ro', 'tr-tr', 'el-gr', 'uk-ua', 'he-il', 'id-id', 'ms-my',
  'th-th', 'vi-vn', 'bg-bg', 'hr-hr', 'ca-es',
];

describe('LOCALE_CATALOGUE', () => {
  it('holds 67 entries with unique, well-formed codes', () => {
    expect(LOCALE_CATALOGUE).toHaveLength(67);
    const codes = LOCALE_CATALOGUE.map((entry) => entry.code);
    expect(new Set(codes).size).toBe(67);
    for (const entry of LOCALE_CATALOGUE) {
      expect(entry.code).toMatch(/^[a-z]{2}-[a-z]{2}$/);
      expect(entry.english).not.toBe('');
      expect(entry.local).not.toBe('');
    }
  });

  it('keeps the hub picker order at the top and appends the API-only codes', () => {
    expect(LOCALE_CODES.slice(0, 35)).toEqual(HUB_PICKER_ORDER);
    expect(LOCALE_CODES.slice(35)[0]).toBe('en-gb');
    expect(LOCALE_CODES[LOCALE_CODES.length - 1]).toBe('tm-tm');
  });

  it('distinguishes the two Norwegian codes', () => {
    expect(findLocaleEntry('nb-no')).toEqual({ code: 'nb-no', english: 'Norwegian Bokmål', local: 'Norsk bokmål' });
    expect(findLocaleEntry('no-no')).toEqual({ code: 'no-no', english: 'Norwegian', local: 'Norsk' });
  });

  it('labels an entry as the local name, a middle dot, and the code', () => {
    expect(localeLabel(findLocaleEntry('it-it')!)).toBe('Italiano · it-it');
  });

  it('finds an entry by code and answers null outside the catalogue', () => {
    expect(findLocaleEntry('it-it')?.english).toBe('Italian');
    expect(findLocaleEntry('xx-xx')).toBeNull();
  });
});

describe('isLocale', () => {
  it('accepts every catalogue code', () => {
    for (const code of LOCALE_CODES) {
      expect(isLocale(code)).toBe(true);
    }
  });

  it('refuses everything else', () => {
    expect(isLocale('xx-xx')).toBe(false);
    expect(isLocale('IT-IT')).toBe(false);
    expect(isLocale('')).toBe(false);
    expect(isLocale(undefined)).toBe(false);
    expect(isLocale(null)).toBe(false);
    expect(isLocale(42)).toBe(false);
  });
});
