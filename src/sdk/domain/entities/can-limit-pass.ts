import type { ConnectorLimitRule } from './connector-limit-rules';
import { type DeclaredLimit, isLiteralLimit, limitWithValues } from './declared-limit-rules';
import type { KnownValues, SchemaDefinition } from './schema-value-change';

/**
 * Whether a `range` or a `prefix` leaves a value that the parameter takes, as
 * far as that is simple to see: true when nothing says otherwise. A literal of
 * `fixed` and `oneOf` is parsed instead.
 */
export function canLimitPass(rule: ConnectorLimitRule, { listed, checks }: KnownValues): boolean {
  switch (rule.form) {
    case 'range': {
      const { min: { value: min }, max: { value: max } } = rule.operands;
      return listed === null
        ? checks.every((check) => leavesNumber(check, { min, max }))
        : listed.some((value) => typeof value === 'number' && value >= min && value <= max);
    }
    case 'prefix': {
      const { value } = rule.operands.value;
      return listed === null
        ? checks.every((check) => leavesText(check, value))
        : listed.some((text) => typeof text === 'string' && text.startsWith(value));
    }
    default:
      return true;
  }
}

/**
 * The same for a limit with bound values. The bound side of a range is unknown,
 * so it leaves every number. The other forms have no literal beside a bound value.
 */
export function canDeclaredLimitPass(limit: DeclaredLimit, known: KnownValues): boolean {
  return (!isLiteralLimit(limit) && limit.form !== 'range')
    || canLimitPass(limitWithValues(limit, (_operand, position) => (position === 'min' ? -Infinity : Infinity)), known);
}

/** Whether a text with these values can have a character, which the text of a `prefix` needs. */
export function canHaveCharacters({ listed, checks }: KnownValues): boolean {
  return listed === null
    ? !checks.some(({ check, maximum, length }) => (check === 'max_length' && maximum === 0) || (check === 'length_equals' && length === 0))
    : listed.some((text) => text !== '');
}

function leavesNumber({ check, value, inclusive, format }: SchemaDefinition, { min, max }: { readonly min: number; readonly max: number }): boolean {
  if (check === 'greater_than' && typeof value === 'number') {
    return inclusive === true ? max >= value : max > value;
  }
  if (check === 'less_than' && typeof value === 'number') {
    return inclusive === true ? min <= value : min < value;
  }
  // `safeint`, `int32` and `uint32`
  return !(check === 'number_format' && String(format).includes('int')) || Math.ceil(min) <= Math.floor(max);
}

/** zod counts the characters of a text, not its UTF-16 units. */
function leavesText({ check, format, maximum, length, prefix }: SchemaDefinition, start: string): boolean {
  if (check === 'max_length' && typeof maximum === 'number') {
    return [...start].length <= maximum;
  }
  if (check === 'length_equals' && typeof length === 'number') {
    return [...start].length <= length;
  }
  return !(check === 'string_format' && format === 'starts_with' && typeof prefix === 'string') || prefix.startsWith(start) || start.startsWith(prefix);
}
