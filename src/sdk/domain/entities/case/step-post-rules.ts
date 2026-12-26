import { CASE_CATEGORY_NAME_PATTERN, MAX_CASE_CATEGORY_CHARS } from './case-category-limits';
import type { DroppedStepPost, StepPost } from './step-post';

/*
 * The rules of a post that need no knowledge of the case. The platform
 * applies its own, `packages/cases/src/domain/entities/step-posts.ts` and the
 * limits beside it, and a test of the API compares the two. The test runs
 * this file from its source, so it imports only the limits of a category.
 */

const COMMENT_KINDS = ['note', 'decision', 'problem'] as const;

/** The most posts of one attempt, files included. */
export const MAX_POSTS_PER_ATTEMPT = 20;

/** The most files among them. */
export const MAX_FILES_PER_ATTEMPT = 10;

/** The most bytes of all posts of an attempt, as JSON in UTF-8. The contents of files do not count. */
export const MAX_STEP_POSTS_BYTES = 32_768;

/** The most dropped posts that a result lists. */
export const MAX_DROPPED_POSTS = 20;

/** The longest message of a dropped post, in UTF-16 code units. */
export const MAX_DROPPED_POST_MESSAGE_CHARS = 300;

export const MAX_CASE_COMMENT_CHARS = 2_000;
export const MAX_CASE_TITLE_CHARS = 120;
export const MAX_CASE_TAG_KEY_CHARS = 64;
export const MAX_CASE_TAG_VALUE_CHARS = 1_000;
export const CASE_TAG_KEY_PATTERN = /^[a-z0-9-]+$/;

/** The largest file of a case: 100 MiB. */
export const MAX_CASE_FILE_BYTES = 104_857_600;
export const MAX_CASE_FILE_NAME_BYTES = 255;
export const MAX_CASE_FILE_CONTENT_TYPE_CHARS = 127;

const LINE_BREAK = /[\r\n\u2028\u2029]/u;
/** A control character, a path separator, a character that changes the direction of the text around it, or half of a surrogate pair. */
const REFUSED_IN_FILE_NAME = /[\p{Cc}\p{Bidi_Control}\p{Cs}/\\]/u;
const CONTENT_TYPE = /^[a-z0-9][a-z0-9!#$&^_.+-]*\/[a-z0-9][a-z0-9!#$&^_.+-]*$/;

/** Why a post or a file is refused, in the words of the platform. */
export type StepPostRefusal = Pick<DroppedStepPost, 'code' | 'message'>;

/** What the members of a post are before anybody checked them. A task written in JavaScript can pass anything. */
export type StepPostDraft =
  | { readonly kind: 'comment'; readonly commentKind: unknown; readonly text: unknown }
  | { readonly kind: 'title'; readonly title: unknown }
  | { readonly kind: 'category'; readonly category: unknown }
  | { readonly kind: 'tag'; readonly key: unknown; readonly value: unknown };

export type CheckedStepPost =
  | { readonly ok: true; readonly post: StepPost }
  | { readonly ok: false; readonly refusal: StepPostRefusal };

/** The post as it is sent, or why it is not. */
export function checkStepPost(draft: StepPostDraft): CheckedStepPost {
  switch (draft.kind) {
    case 'comment': {
      const commentKind = COMMENT_KINDS.find((one) => one === draft.commentKind);
      const text = trimmedText(draft.text);
      return commentKind === undefined || text === '' || text.length > MAX_CASE_COMMENT_CHARS
        ? refused('case/invalid-comment', 'A comment is 1 to 2000 characters of text and a note, a decision or a problem.')
        : { ok: true, post: { kind: 'comment', commentKind, text } };
    }
    case 'title': {
      const title = trimmedText(draft.title);
      return title === '' || title.length > MAX_CASE_TITLE_CHARS || LINE_BREAK.test(title)
        ? refused('case/invalid-title', 'The title must be one line of 1 to 120 characters.')
        : { ok: true, post: { kind: 'title', title } };
    }
    case 'category': {
      const { category } = draft;
      return typeof category === 'string' && isCategoryPath(category)
        ? { ok: true, post: { kind: 'category', category } }
        : refused('case/unknown-category', `"${String(category)}" is not a category of this site. Categories are declared in dev/cloud/src/cases/categories.ts.`);
    }
    case 'tag':
      return checkTag(draft.key, draft.value);
  }
}

function checkTag(key: unknown, value: unknown): CheckedStepPost {
  if (typeof key !== 'string' || key.length > MAX_CASE_TAG_KEY_CHARS || !CASE_TAG_KEY_PATTERN.test(key)) {
    return refused('case/invalid-tag', 'A tag key is 1 to 64 lowercase letters, digits or dashes.');
  }
  if (typeof value !== 'string' || value.trim() === '' || value.length > MAX_CASE_TAG_VALUE_CHARS) {
    return refused('case/invalid-tag', 'A tag value is a text of 1 to 1000 characters.');
  }
  return { ok: true, post: { kind: 'tag', key, value: wellFormed(value) } };
}

export interface StepFileDraft {
  readonly name: unknown;
  readonly contentType: unknown;
  readonly sizeBytes: number;
}

/** What the platform is told about a file before its upload. */
export interface CheckedStepFile {
  readonly name: string;
  readonly contentType: string;
  readonly sizeBytes: number;
}

/** The name and the content type as the case keeps them, or why the file is refused. */
export function checkStepFile({ name, contentType, sizeBytes }: StepFileDraft):
  | { readonly ok: true; readonly file: CheckedStepFile }
  | { readonly ok: false; readonly refusal: StepPostRefusal } {
  const parsedName = typeof name === 'string' ? name.trim().normalize('NFC') : '';
  if (parsedName === '' || bytesOf(parsedName) > MAX_CASE_FILE_NAME_BYTES || REFUSED_IN_FILE_NAME.test(parsedName) || parsedName === '.' || parsedName === '..') {
    return refused('case/invalid-file', 'A file name is 1 to 255 bytes long and has no "/", "\\" or control character.');
  }
  const parsedType = typeof contentType === 'string' ? contentType.split(';', 1)[0].trim().toLowerCase() : '';
  if (parsedType.length > MAX_CASE_FILE_CONTENT_TYPE_CHARS || !CONTENT_TYPE.test(parsedType)) {
    return refused('case/invalid-file', `"${String(contentType)}" is not a content type. Send one such as application/pdf.`);
  }
  if (sizeBytes < 1 || sizeBytes > MAX_CASE_FILE_BYTES) {
    return refused('case/invalid-file', `A file has 1 to 104857600 bytes (100 MiB); "${parsedName}" has ${sizeBytes}.`);
  }
  return { ok: true, file: { name: parsedName, contentType: parsedType, sizeBytes } };
}

export const TOO_MANY_POSTS: StepPostRefusal = {
  code: 'case/too-many-posts',
  message: 'An attempt posts at most 20 times to its case, 10 of them files.',
};

export const POSTS_TOO_LARGE: StepPostRefusal = {
  code: 'case/posts-too-large',
  message: 'The posts of an attempt have at most 32768 bytes together.',
};

/** Why these are more posts than an attempt has, or null when they fit. */
export function refusalOfPosts(posts: readonly StepPost[]): StepPostRefusal | null {
  if (posts.length > MAX_POSTS_PER_ATTEMPT || posts.filter(({ kind }) => kind === 'file').length > MAX_FILES_PER_ATTEMPT) {
    return TOO_MANY_POSTS;
  }
  return bytesOf(JSON.stringify(posts)) > MAX_STEP_POSTS_BYTES ? POSTS_TOO_LARGE : null;
}

function refused(code: string, message: string): { readonly ok: false; readonly refusal: StepPostRefusal } {
  return { ok: false, refusal: { code, message: cutMessage(message) } };
}

/**
 * A message as a result carries it: one line, cut at the limit without
 * splitting a character. It can quote what a step gave in place of a value, so
 * U+FFFD stands for each control character and each half of a surrogate pair.
 * JSON writes those in six bytes, and the messages have to leave room for the
 * output of the step.
 */
function cutMessage(message: string): string {
  const legible = wellFormed(message).replace(/\s+/gu, ' ').replace(/\p{Cc}/gu, '\uFFFD');
  return legible.slice(0, MAX_DROPPED_POST_MESSAGE_CHARS).replace(/[\uD800-\uDBFF]$/, '');
}

function isCategoryPath(path: string): boolean {
  return path.length <= MAX_CASE_CATEGORY_CHARS && path.split('/').every((name) => CASE_CATEGORY_NAME_PATTERN.test(name));
}

function trimmedText(value: unknown): string {
  return typeof value === 'string' ? wellFormed(value).trim() : '';
}

/** U+FFFD in place of half of a surrogate pair, which a text can have after it was cut and UTF-8 cannot write. */
function wellFormed(text: string): string {
  return text.replace(/\p{Cs}/gu, '\uFFFD');
}

function bytesOf(text: string): number {
  return new TextEncoder().encode(text).byteLength;
}
