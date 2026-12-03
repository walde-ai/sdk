/**
 * One entry of the locale catalogue: a code, its English name, and its
 * name in the language itself.
 */
export interface LocaleEntry {
  readonly code: string;
  readonly english: string;
  readonly local: string;
}

/**
 * The single labelled locale catalogue every client consumes — the hub's
 * translation picker and primary-language selectors and the CLI all read
 * it from here. The first 35 rows keep the hub picker's historical order;
 * the remaining rows are the codes the API accepted that the picker did
 * not, in the API's own order, so no code a user could pick disappears.
 * The API keeps its own code list (`LOCALES`, which cannot import this
 * package) and a parity test pins the two to the same set.
 */
export const LOCALE_CATALOGUE: readonly LocaleEntry[] = [
  { code: 'en-us', english: 'English', local: 'English' },
  { code: 'fr-fr', english: 'French', local: 'Français' },
  { code: 'de-de', english: 'German', local: 'Deutsch' },
  { code: 'it-it', english: 'Italian', local: 'Italiano' },
  { code: 'es-es', english: 'Spanish', local: 'Español' },
  { code: 'pt-br', english: 'Portuguese (Brazil)', local: 'Português (Brasil)' },
  { code: 'pt-pt', english: 'Portuguese (Portugal)', local: 'Português (Portugal)' },
  { code: 'nl-nl', english: 'Dutch', local: 'Nederlands' },
  { code: 'pl-pl', english: 'Polish', local: 'Polski' },
  { code: 'ru-ru', english: 'Russian', local: 'Русский' },
  { code: 'zh-cn', english: 'Chinese (Simplified)', local: '中文（简体）' },
  { code: 'zh-tw', english: 'Chinese (Traditional)', local: '中文（繁體）' },
  { code: 'ja-jp', english: 'Japanese', local: '日本語' },
  { code: 'ko-kr', english: 'Korean', local: '한국어' },
  { code: 'ar-sa', english: 'Arabic', local: 'العربية' },
  { code: 'hi-in', english: 'Hindi', local: 'हिन्दी' },
  { code: 'sv-se', english: 'Swedish', local: 'Svenska' },
  { code: 'da-dk', english: 'Danish', local: 'Dansk' },
  { code: 'nb-no', english: 'Norwegian Bokmål', local: 'Norsk bokmål' },
  { code: 'fi-fi', english: 'Finnish', local: 'Suomi' },
  { code: 'cs-cz', english: 'Czech', local: 'Čeština' },
  { code: 'sk-sk', english: 'Slovak', local: 'Slovenčina' },
  { code: 'hu-hu', english: 'Hungarian', local: 'Magyar' },
  { code: 'ro-ro', english: 'Romanian', local: 'Română' },
  { code: 'tr-tr', english: 'Turkish', local: 'Türkçe' },
  { code: 'el-gr', english: 'Greek', local: 'Ελληνικά' },
  { code: 'uk-ua', english: 'Ukrainian', local: 'Українська' },
  { code: 'he-il', english: 'Hebrew', local: 'עברית' },
  { code: 'id-id', english: 'Indonesian', local: 'Bahasa Indonesia' },
  { code: 'ms-my', english: 'Malay', local: 'Bahasa Melayu' },
  { code: 'th-th', english: 'Thai', local: 'ภาษาไทย' },
  { code: 'vi-vn', english: 'Vietnamese', local: 'Tiếng Việt' },
  { code: 'bg-bg', english: 'Bulgarian', local: 'Български' },
  { code: 'hr-hr', english: 'Croatian', local: 'Hrvatski' },
  { code: 'ca-es', english: 'Catalan', local: 'Català' },
  { code: 'en-gb', english: 'English (United Kingdom)', local: 'English' },
  { code: 'en-ca', english: 'English (Canada)', local: 'English' },
  { code: 'en-au', english: 'English (Australia)', local: 'English' },
  { code: 'es-mx', english: 'Spanish (Mexico)', local: 'Español (México)' },
  { code: 'es-ar', english: 'Spanish (Argentina)', local: 'Español (Argentina)' },
  { code: 'es-co', english: 'Spanish (Colombia)', local: 'Español (Colombia)' },
  { code: 'fr-ca', english: 'French (Canada)', local: 'Français (Canada)' },
  { code: 'de-at', english: 'German (Austria)', local: 'Deutsch (Österreich)' },
  { code: 'de-ch', english: 'German (Switzerland)', local: 'Deutsch (Schweiz)' },
  { code: 'nl-be', english: 'Dutch (Belgium)', local: 'Nederlands (België)' },
  { code: 'no-no', english: 'Norwegian', local: 'Norsk' },
  { code: 'sl-si', english: 'Slovenian', local: 'Slovenščina' },
  { code: 'et-ee', english: 'Estonian', local: 'Eesti' },
  { code: 'lv-lv', english: 'Latvian', local: 'Latviešu' },
  { code: 'lt-lt', english: 'Lithuanian', local: 'Lietuvių' },
  { code: 'be-by', english: 'Belarusian', local: 'Беларуская' },
  { code: 'ar-ae', english: 'Arabic (United Arab Emirates)', local: 'العربية' },
  { code: 'ar-eg', english: 'Arabic (Egypt)', local: 'العربية' },
  { code: 'fa-ir', english: 'Persian (Iran)', local: 'فارسی' },
  { code: 'bn-bd', english: 'Bengali (Bangladesh)', local: 'বাংলা' },
  { code: 'ur-pk', english: 'Urdu (Pakistan)', local: 'اردو' },
  { code: 'tl-ph', english: 'Filipino', local: 'Filipino' },
  { code: 'zh-hk', english: 'Chinese (Hong Kong)', local: '中文（香港）' },
  { code: 'mn-mn', english: 'Mongolian', local: 'Монгол' },
  { code: 'ka-ge', english: 'Georgian', local: 'ქართული' },
  { code: 'hy-am', english: 'Armenian', local: 'Հայերեն' },
  { code: 'az-az', english: 'Azerbaijani', local: 'Azərbaycan dili' },
  { code: 'kk-kz', english: 'Kazakh', local: 'Қазақ тілі' },
  { code: 'ky-kg', english: 'Kyrgyz', local: 'Кыргызча' },
  { code: 'uz-uz', english: 'Uzbek', local: "Oʻzbekcha" },
  { code: 'tg-tj', english: 'Tajik', local: 'Тоҷикӣ' },
  { code: 'tm-tm', english: 'Turkmen', local: 'Türkmençe' },
] as const;

/** A locale code of the catalogue. */
export type Locale = (typeof LOCALE_CATALOGUE)[number]['code'];

/** Every catalogue code, in catalogue order. */
export const LOCALE_CODES: readonly Locale[] = LOCALE_CATALOGUE.map((entry) => entry.code);

/** Type guard: whether a value is one of the catalogue codes. */
export function isLocale(value: unknown): value is Locale {
  return typeof value === 'string' && (LOCALE_CODES as readonly string[]).includes(value);
}

/** The label every selector renders for a catalogue entry: the local name, a middle dot, and the code. */
export function localeLabel(entry: LocaleEntry): string {
  return `${entry.local} · ${entry.code}`;
}

/** The catalogue entry of a code, or null for a code outside the catalogue. */
export function findLocaleEntry(code: string): LocaleEntry | null {
  return LOCALE_CATALOGUE.find((entry) => entry.code === code) ?? null;
}
