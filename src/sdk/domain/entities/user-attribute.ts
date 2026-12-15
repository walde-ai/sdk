const WALDE_USER_ATTRIBUTE_BRAND: unique symbol = Symbol('WaldeUserAttribute');

/**
 * The primitive types supported for custom user pool attributes.
 */
export type WaldeUserAttributeType = 'string' | 'number' | 'boolean';

const VALID_ATTRIBUTE_TYPES: ReadonlySet<string> = new Set(['string', 'number', 'boolean']);

/**
 * Frozen descriptor for one custom attribute declared on a `WaldeUserPool`.
 * Attributes are required by default; calling `.optional()` marks them optional.
 */
export interface WaldeUserAttributeDefinition<
  TType extends WaldeUserAttributeType = WaldeUserAttributeType,
  TRequired extends boolean = boolean,
> {
  readonly type: TType;
  readonly required: TRequired;
  optional(): WaldeUserAttributeDefinition<TType, false>;
}

interface BrandedWaldeUserAttributeDefinition<
  TType extends WaldeUserAttributeType,
  TRequired extends boolean,
> extends WaldeUserAttributeDefinition<TType, TRequired> {
  readonly [WALDE_USER_ATTRIBUTE_BRAND]: true;
}

function createAttributeDefinition<
  TType extends WaldeUserAttributeType,
  TRequired extends boolean,
>(
  type: TType,
  required: TRequired,
  optionalVariant?: WaldeUserAttributeDefinition<TType, false>,
): WaldeUserAttributeDefinition<TType, TRequired> {
  const descriptor: BrandedWaldeUserAttributeDefinition<TType, TRequired> = {
    [WALDE_USER_ATTRIBUTE_BRAND]: true,
    type,
    required,
    optional(): WaldeUserAttributeDefinition<TType, false> {
      if (optionalVariant !== undefined) {
        return optionalVariant;
      }
      return descriptor as unknown as WaldeUserAttributeDefinition<TType, false>;
    },
  };
  return Object.freeze(descriptor);
}

const STRING_OPTIONAL = createAttributeDefinition('string', false);
const STRING_REQUIRED = createAttributeDefinition('string', true, STRING_OPTIONAL);
const NUMBER_OPTIONAL = createAttributeDefinition('number', false);
const NUMBER_REQUIRED = createAttributeDefinition('number', true, NUMBER_OPTIONAL);
const BOOLEAN_OPTIONAL = createAttributeDefinition('boolean', false);
const BOOLEAN_REQUIRED = createAttributeDefinition('boolean', true, BOOLEAN_OPTIONAL);

/**
 * Runtime guard identifying descriptors produced by `WaldeUserAttribute`.
 */
export function isWaldeUserAttributeDefinition(
  value: unknown,
): value is WaldeUserAttributeDefinition<WaldeUserAttributeType, boolean> {
  if (typeof value !== 'object' || value === null) {
    return false;
  }
  const candidate = value as Record<PropertyKey, unknown>;
  return (
    candidate[WALDE_USER_ATTRIBUTE_BRAND] === true &&
    typeof candidate.type === 'string' &&
    VALID_ATTRIBUTE_TYPES.has(candidate.type) &&
    typeof candidate.required === 'boolean'
  );
}

/**
 * Builder for typed custom user attributes declared in a `WaldeUserPool`'s
 * `static readonly attributes`.
 */
export class WaldeUserAttribute {
  static string(): WaldeUserAttributeDefinition<'string', true> {
    return STRING_REQUIRED;
  }

  static number(): WaldeUserAttributeDefinition<'number', true> {
    return NUMBER_REQUIRED;
  }

  static boolean(): WaldeUserAttributeDefinition<'boolean', true> {
    return BOOLEAN_REQUIRED;
  }
}
