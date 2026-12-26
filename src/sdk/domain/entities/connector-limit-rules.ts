/**
 * The rules of a limit on a parameter of a connector's tool. The SDK and the
 * API each have this file with the same text, because neither can import the
 * other; a test of the API compares the two. It imports nothing.
 */

export type ConnectorLimitForm = 'fixed' | 'oneOf' | 'prefix' | 'range';

export type ConnectorLimitValue = string | number | boolean;

/** What a limit compares with. A literal is the one kind there is. */
export interface ConnectorLimitOperand<TValue extends ConnectorLimitValue = ConnectorLimitValue> {
  readonly kind: 'literal';
  readonly value: TValue;
}

/** The form of a limit with its operands. */
export type ConnectorLimitRule =
  | { readonly form: 'fixed'; readonly operands: { readonly value: ConnectorLimitOperand } }
  | { readonly form: 'oneOf'; readonly operands: { readonly values: readonly ConnectorLimitOperand[] } }
  | { readonly form: 'prefix'; readonly operands: { readonly value: ConnectorLimitOperand<string> } }
  | { readonly form: 'range'; readonly operands: { readonly min: ConnectorLimitOperand<number>; readonly max: ConnectorLimitOperand<number> } };

/** The limit of one top-level parameter, as the manifest, the entries of an agent's version and the record of a run hold it. */
export type ConnectorLimit = ConnectorLimitRule & { readonly parameter: string };

/** The type of a parameter that can have a limit, or of its elements. */
export type LimitableType = 'string' | 'number' | 'boolean';

export const MAX_LIMIT_VALUES = 100;
export const MAX_LIMIT_TEXT_LENGTH = 1_024;
/** The entries of one run, as JSON. */
export const MAX_RUN_CONNECTOR_ENTRIES_BYTES = 100 * 1_024;

/** The table that holds the record of a run can store every number between these, and few beyond them. */
const MAX_LIMIT_NUMBER = 1e125;
const MIN_LIMIT_NUMBER = 1e-125;

const OPERANDS_OF_FORM: Readonly<Record<ConnectorLimitForm, readonly string[]>> = {
  fixed: ['value'],
  oneOf: ['values'],
  prefix: ['value'],
  range: ['min', 'max'],
};

const TYPES_OF_FORM: Readonly<Record<ConnectorLimitForm, readonly LimitableType[]>> = {
  fixed: ['string', 'number', 'boolean'],
  oneOf: ['string', 'number', 'boolean'],
  prefix: ['string'],
  range: ['number'],
};

export function isConnectorLimitForm(form: unknown): form is ConnectorLimitForm {
  return typeof form === 'string' && Object.prototype.hasOwnProperty.call(OPERANDS_OF_FORM, form);
}

export function doesLimitFit(form: ConnectorLimitForm, type: LimitableType): boolean {
  return TYPES_OF_FORM[form].includes(type);
}

/** Which rule a limit from outside breaks, as the end of a sentence, or null for a `ConnectorLimitRule`. Nothing unknown is passed over. */
export function connectorLimitViolation({ form, operands }: { readonly form: unknown; readonly operands: unknown }): string | null {
  if (!isConnectorLimitForm(form)) {
    return 'this form is unknown';
  }
  const names = OPERANDS_OF_FORM[form];
  if (!hasExactly(operands, names)) {
    return `its operands must be ${names.join(' and ')}`;
  }
  const values: unknown = form === 'oneOf' ? operands.values : names.map((name) => operands[name]);
  if (!Array.isArray(values) || values.length === 0 || values.length > MAX_LIMIT_VALUES) {
    return `it takes 1 to ${MAX_LIMIT_VALUES} values`;
  }
  const literals: unknown[] = [];
  for (const operand of values as readonly unknown[]) {
    if (!hasExactly(operand, ['kind', 'value']) || operand.kind !== 'literal') {
      return 'its operands must be literals';
    }
    const violation = valueViolation(operand.value);
    if (violation !== null) {
      return violation;
    }
    literals.push(operand.value);
  }
  switch (form) {
    case 'fixed':
      return null;
    case 'oneOf':
      return new Set(literals).size === literals.length ? null : 'a value is there twice';
    case 'prefix':
      return typeof literals[0] !== 'string' ? 'it takes a text' : literals[0] === '' ? 'its text must not be empty' : null;
    case 'range':
      return rangeViolation(literals[0], literals[1]);
  }
}

/** Every literal that a parameter is compared with. */
export function literalsOf(rule: ConnectorLimitRule): readonly ConnectorLimitValue[] {
  switch (rule.form) {
    case 'fixed':
    case 'prefix':
      return [rule.operands.value.value];
    case 'oneOf':
      return rule.operands.values.map(({ value }) => value);
    case 'range':
      return [rule.operands.min.value, rule.operands.max.value];
  }
}

/**
 * The limits of one entry in their one order: by parameter, each with its
 * members in a fixed order. The values of `oneOf` keep the order of the code.
 */
export function canonicalLimits(limits: readonly ConnectorLimit[]): readonly ConnectorLimit[] {
  return limits.map(canonicalLimit).sort((left, right) => (left.parameter < right.parameter ? -1 : 1));
}

function canonicalLimit(limit: ConnectorLimit): ConnectorLimit {
  const { parameter } = limit;
  switch (limit.form) {
    case 'fixed':
      return { parameter, form: limit.form, operands: { value: literal(limit.operands.value) } };
    case 'oneOf':
      return { parameter, form: limit.form, operands: { values: limit.operands.values.map(literal) } };
    case 'prefix':
      return { parameter, form: limit.form, operands: { value: literal(limit.operands.value) } };
    case 'range':
      return { parameter, form: limit.form, operands: { min: literal(limit.operands.min), max: literal(limit.operands.max) } };
  }
}

function literal<TValue extends ConnectorLimitValue>({ value }: ConnectorLimitOperand<TValue>): ConnectorLimitOperand<TValue> {
  return { kind: 'literal', value };
}

function valueViolation(value: unknown): string | null {
  switch (typeof value) {
    case 'boolean':
      return null;
    case 'string':
      return value.length > MAX_LIMIT_TEXT_LENGTH ? 'a text has at most 1,024 characters' : null;
    case 'number':
      if (!Number.isFinite(value)) {
        return 'a number must be finite';
      }
      return value !== 0 && (Math.abs(value) > MAX_LIMIT_NUMBER || Math.abs(value) < MIN_LIMIT_NUMBER) ? 'a number must be 0 or between 1e-125 and 1e125, with either sign' : null;
    default:
      return 'a value must be a text, a number or a boolean';
  }
}

function rangeViolation(min: unknown, max: unknown): string | null {
  if (typeof min !== 'number' || typeof max !== 'number') {
    return 'min and max must be numbers';
  }
  return min > max ? 'min must not be greater than max' : null;
}

function hasExactly(value: unknown, names: readonly string[]): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    && Object.keys(value).length === names.length && names.every((name) => Object.prototype.hasOwnProperty.call(value, name));
}
