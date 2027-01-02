import { isUserLanguage } from '@/sdk/domain/entities/user-language';
import { WaldeValidationError } from '@/sdk/domain/errors';

export interface SiteUserPoolProfileInput {
  readonly name?: string;
  /** Two small letters, such as `it`. */
  readonly language?: string;
  readonly attributes?: Readonly<Record<string, string>>;
}

/** What `profile()` and `groups()` have collected for a user, on a site or in a local pool. */
export interface SiteUserDraft {
  readonly name?: string;
  readonly language?: string;
  readonly attributes: Readonly<Record<string, string>>;
  readonly groups: readonly string[];
}

export const EMPTY_SITE_USER_DRAFT: SiteUserDraft = Object.freeze({ attributes: Object.freeze({}), groups: Object.freeze([]) });

/** The later value wins, and a value that is not given leaves the earlier one. */
export function draftWithProfile(draft: SiteUserDraft, { attributes = {}, language, name }: SiteUserPoolProfileInput): SiteUserDraft {
  return {
    ...draft,
    ...(name === undefined ? {} : { name }),
    ...(language === undefined ? {} : { language }),
    attributes: { ...draft.attributes, ...attributes },
  };
}

export function draftWithGroups(draft: SiteUserDraft, names: readonly string[]): SiteUserDraft {
  return { ...draft, groups: [...draft.groups, ...names] };
}

/** @throws WaldeValidationError */
export function assertDraftLanguage({ language }: SiteUserDraft): void {
  if (language !== undefined && !isUserLanguage(language)) {
    throw new WaldeValidationError('user-pool/language: The language of a user is two small letters, such as "it".', { language });
  }
}

/**
 * What `update()` changes. It refuses what it would not change, so nobody
 * takes a group or an attribute for written.
 *
 * @throws WaldeValidationError
 */
export function changesOfDraft(draft: SiteUserDraft): Pick<SiteUserDraft, 'name' | 'language'> {
  const { attributes, groups, language, name } = draft;
  if (groups.length > 0 || Object.keys(attributes).length > 0) {
    throw new WaldeValidationError('user-pool/update: update() changes the name and the language of a user. Use group(name).add() for a group, and cloud code for an attribute.');
  }
  if (name === undefined && language === undefined) {
    throw new WaldeValidationError('user-pool/update: update() needs a name or a language from profile().');
  }
  assertDraftLanguage(draft);
  return { ...(name === undefined ? {} : { name }), ...(language === undefined ? {} : { language }) };
}
