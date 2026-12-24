import { WaldeConfigurationError } from '@/sdk/domain/errors/walde-configuration-error';
import { isWaldeAuthRule } from './auth-rule';
import { WaldeFeed, isAnyParamsCheck, isUndeclaredCheck, type WaldeFeedClass, type WaldeFeedInstance } from './feed';
import { FeedDefinition, type FeedCheck } from './feed-definition';
import { WaldeGrant } from './grant/walde-grant';
import { kebabToPascal, pascalToKebab } from './resource-names';
import type { WaldeInputSchema, WaldeInputSchemaResult } from './task-input';

const FEED_FILE_EXTENSION = '.ts';
/** The kind of a feed's own grant, which `permissions` of a feed may not hold. */
const FEED_KIND = 'feed';

/** A feed's name: 1 to 50 lowercase letters, digits or inner dashes, what one segment of a path holds. */
export const FEED_NAME_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,48}[a-z0-9])?$/;

/** The path of a feed's file, as messages name it. */
export function feedFilePath(name: string): string {
  return `dev/cloud/src/feeds/${name}${FEED_FILE_EXTENSION}`;
}

export function isWaldeFeedClass(value: unknown): value is WaldeFeedClass {
  return typeof value === 'function'
    && value !== WaldeFeed
    && (value as { prototype?: unknown }).prototype instanceof WaldeFeed;
}

function describeValue(value: unknown): string {
  if (typeof value === 'function') {
    return `the class or function "${value.name || '(anonymous)'}"`;
  }
  if (value === null) {
    return 'null';
  }
  return Array.isArray(value) ? 'an array' : typeof value;
}

function isSchema(value: unknown): value is WaldeInputSchema<unknown> {
  return typeof value === 'object' && value !== null && typeof (value as { safeParse?: unknown }).safeParse === 'function';
}

/**
 * Whether a refusal says that the value has the wrong shape as a whole: an
 * issue at the root that no `refine` of the author raised.
 */
function refusesTheShape(result: WaldeInputSchemaResult<unknown>): boolean {
  const issues = result.error?.issues ?? [];
  return issues.some((issue): boolean => issue.path.length === 0 && (issue as { code?: unknown }).code !== 'custom');
}

/**
 * Whether the feed has parameters, decided by what its schema accepts, or
 * `null` for a schema that is neither: a feed without parameters accepts
 * `undefined` and refuses an object, and a feed with them refuses
 * `undefined` and does not refuse an object for being one.
 */
function readsParameters(schema: WaldeInputSchema<unknown>): boolean | null {
  const nothing = schema.safeParse(undefined);
  const object = schema.safeParse({});
  if (nothing.success) {
    return object.success ? null : false;
  }
  return object.success || !refusesTheShape(object) ? true : null;
}

/** Where a definition is read from, in the words its refusals start with. */
interface FeedSource {
  readonly name: string;
  readonly file: string;
}

function refusal(source: FeedSource, message: string, details: Record<string, unknown> = {}): WaldeConfigurationError {
  return new WaldeConfigurationError(`${source.file}: ${message}`, { ...details, feed: source.name, filePath: source.file });
}

/**
 * `FeedDefinitionReader` turns a feed into data, as `FilesDefinitionReader`
 * does for file stores. `fromModule` reads a feed file and applies the rules
 * of the file; `fromClass` reads a class at run time and names it by its
 * class (`OrderStatus` is `order-status`). Both apply the rules of the
 * members and throw `WaldeConfigurationError` naming the file.
 */
export class FeedDefinitionReader {
  fromModule(moduleNamespace: object, filePath: string): FeedDefinition {
    const fileName = filePath.split(/[\\/]/).pop() ?? '';
    const stem = fileName.endsWith(FEED_FILE_EXTENSION) ? fileName.slice(0, -FEED_FILE_EXTENSION.length) : fileName;
    const source: FeedSource = { name: stem, file: feedFilePath(stem) };
    if (!FEED_NAME_PATTERN.test(stem)) {
      throw refusal(source, 'a feed name has 1 to 50 lowercase letters, digits or inner dashes.');
    }
    const expected = kebabToPascal(stem);
    if (pascalToKebab(expected) !== stem) {
      throw refusal(source, `the feed name "${stem}" cannot be read back from its class name "${expected}". Start each part between dashes with a letter.`);
    }
    if (isWaldeFeedClass((moduleNamespace as { default?: unknown }).default)) {
      throw refusal(source, 'a feed file exports its class by name, never as the default export.');
    }
    const feedClasses = Object.values(moduleNamespace as Record<string, unknown>).filter(isWaldeFeedClass);
    if (feedClasses.length !== 1) {
      throw refusal(source, feedClasses.length === 0
        ? `a feed file exports one class that extends WaldeFeed; it exports none. Export "class ${expected} extends WaldeFeed".`
        : `a feed file exports one class that extends WaldeFeed; it exports ${feedClasses.length} (${feedClasses.map((feedClass): string => feedClass.name).join(', ')}).`);
    }
    if (feedClasses[0].name !== expected) {
      throw refusal(source, `the class of feed "${stem}" must be named "${expected}"; found "${feedClasses[0].name || '(anonymous)'}".`);
    }
    return this.read(feedClasses[0], source);
  }

  fromClass(feedClass: unknown): FeedDefinition {
    if (!isWaldeFeedClass(feedClass)) {
      throw new WaldeConfigurationError(
        `this.cloud().feed(...) requires a feed class: a class that extends WaldeFeed, exported by name from a file under dev/cloud/src/feeds. Received ${describeValue(feedClass)}.`,
      );
    }
    const name = pascalToKebab(feedClass.name);
    const source: FeedSource = { name, file: feedFilePath(name) };
    if (!FEED_NAME_PATTERN.test(name)) {
      throw refusal(source, 'a feed name has 1 to 50 lowercase letters, digits or inner dashes.');
    }
    return this.read(feedClass, source);
  }

  private read(feedClass: WaldeFeedClass, source: FeedSource): FeedDefinition {
    // Only the base class is abstract, and `isWaldeFeedClass` refused it.
    const feed = new (feedClass as new () => WaldeFeedInstance)();
    const parameters = isSchema(feed.params) ? readsParameters(feed.params) : null;
    if (parameters === null) {
      throw refusal(source, `"params" of feed "${source.name}" must be an object schema, or WaldeInput.none() for a feed without parameters.`);
    }
    if (!isSchema(feed.message)) {
      throw refusal(source, `"message" of feed "${source.name}" must be a schema of a JSON object.`);
    }
    if (feed.auth === undefined) {
      throw refusal(source, `feed "${source.name}" declares no auth rule. Add "readonly auth", for example WaldeAuth.public().`);
    }
    if (!isWaldeAuthRule(feed.auth)) {
      throw refusal(source, `"auth" of feed "${source.name}" must be a rule built with WaldeAuth.`);
    }
    this.refuseFeedGrants(feed, source);
    return new FeedDefinition({ feedClass, feed, name: source.name, parameters, check: this.readCheck(feed, source, parameters) });
  }

  private readCheck(feed: WaldeFeedInstance, source: FeedSource, parameters: boolean): FeedCheck {
    const authorize: unknown = feed.authorize;
    if (isAnyParamsCheck(authorize)) {
      return 'any-params';
    }
    if (!isUndeclaredCheck(authorize)) {
      if (typeof authorize !== 'function') {
        throw refusal(source, `"authorize" of feed "${source.name}" must be a method, or WaldeFeed.ANY_PARAMS.`);
      }
      return 'method';
    }
    if (parameters && feed.auth.kind !== 'public') {
      throw refusal(source, `feed "${source.name}" is private and has parameters, so it must say who may use which. Define authorize({ user, params }), or declare "readonly authorize = WaldeFeed.ANY_PARAMS" when every caller its auth rule admits may use any.`);
    }
    return 'none';
  }

  private refuseFeedGrants(feed: WaldeFeedInstance, source: FeedSource): void {
    if (!Array.isArray(feed.permissions)) {
      return; // `WaldeGrantSet` refuses it with its own message where the grants are read.
    }
    for (const grant of feed.permissions as readonly unknown[]) {
      if (grant instanceof WaldeGrant && grant.kind === FEED_KIND) {
        const granted = pascalToKebab(String((grant.resource as { name?: unknown }).name));
        throw refusal(source, `feed "${source.name}" grants itself access to feed "${granted}". A feed cannot publish; publish from a task.`);
      }
    }
  }
}
