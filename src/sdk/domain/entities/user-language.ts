/** The standard attribute of a user pool that holds the language of a user. */
export const USER_LANGUAGE_ATTRIBUTE = 'locale';

/** Whether a value is a language as Walde writes it: two small letters, such as `it`. */
export function isUserLanguage(value: unknown): value is string {
  return typeof value === 'string' && /^[a-z]{2}$/.test(value);
}

/** The language in the attribute, or undefined. A user can come from elsewhere with another form, such as `it-IT`, which nobody set as a language. */
export function userLanguageOf(attribute: string | undefined): string | undefined {
  return isUserLanguage(attribute) ? attribute : undefined;
}
