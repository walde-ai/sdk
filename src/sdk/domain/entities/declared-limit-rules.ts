/**
 * A limit as a project declares it: with a value of the code, or with a bound
 * value, whose name the code gives and whose value the start of a run does.
 * The manifest and the entries of an agent's version hold both kinds. The
 * record of a run holds literals alone, so its rules stay those of
 * `connector-limit-rules.ts`. The SDK and the API each have this file with the
 * same text; a test of the API compares the two.
 */
import {
  type ConnectorLimit,
  type ConnectorLimitForm,
  type ConnectorLimitOperand,
  type ConnectorLimitRule,
  type ConnectorLimitValue,
  type LimitableType,
  canonicalLimits,
  connectorLimitViolation,
  isConnectorLimitForm,
} from './connector-limit-rules';

/** A value that the project fixes and that is known when a run starts. No model fills it. */
export interface BoundOperand {
  readonly kind: 'bound';
  /** The field of a step's input that holds the value. */
  readonly name: string;
  /** Whether the value may come from an agent of the same workflow. */
  readonly allowAgentValue: boolean;
}

export type DeclaredOperand<TValue extends ConnectorLimitValue = ConnectorLimitValue> = ConnectorLimitOperand<TValue> | BoundOperand;

export type DeclaredLimitRule =
  | ConnectorLimitRule
  | { readonly form: 'fixed' | 'prefix'; readonly operands: { readonly value: BoundOperand } }
  | { readonly form: 'oneOf'; readonly operands: { readonly list: BoundOperand } }
  | { readonly form: 'range'; readonly operands: { readonly min: DeclaredOperand<number>; readonly max: DeclaredOperand<number> } };

/** The limit of one top-level parameter, as the manifest and the entries of an agent's version hold it. */
export type DeclaredLimit = DeclaredLimitRule & { readonly parameter: string };

/** What the value of a name must be. */
export interface BoundType {
  readonly type: LimitableType;
  readonly isList: boolean;
}

/** A bound value where one limit uses it. */
export interface BoundUse extends BoundType {
  readonly name: string;
}

const BOUND_NAME_PATTERN = /^[A-Za-z_][A-Za-z0-9_]{0,63}$/;

/** The operands of each form when one of them is bound. */
const BOUND_OPERANDS_OF_FORM: Readonly<Record<ConnectorLimitForm, readonly string[]>> = {
  fixed: ['value'],
  oneOf: ['list'],
  prefix: ['value'],
  range: ['min', 'max'],
};

export function isBoundName(name: unknown): name is string {
  return typeof name === 'string' && BOUND_NAME_PATTERN.test(name);
}

export function isBoundOperand(operand: unknown): operand is BoundOperand {
  return typeof operand === 'object' && operand !== null && (operand as { readonly kind?: unknown }).kind === 'bound';
}

export function boundOperandsOf({ operands }: { readonly operands: unknown }): readonly BoundOperand[] {
  return typeof operands === 'object' && operands !== null ? Object.values(operands).filter(isBoundOperand) : [];
}

export function isLiteralLimit(limit: DeclaredLimit): limit is ConnectorLimit {
  return boundOperandsOf(limit).length === 0;
}

/** Which rule a declared limit from outside breaks, as the end of a sentence, or null for a `DeclaredLimitRule`. */
export function declaredLimitViolation(rule: { readonly form: unknown; readonly operands: unknown }): string | null {
  const { form } = rule;
  const bound = boundOperandsOf(rule);
  if (bound.length === 0 || !isConnectorLimitForm(form)) {
    return connectorLimitViolation(rule);
  }
  const operands = rule.operands as Readonly<Record<string, unknown>>;
  const names = BOUND_OPERANDS_OF_FORM[form];
  if (Object.keys(operands).length !== names.length || !names.every((name) => Object.prototype.hasOwnProperty.call(operands, name))) {
    return `its operands must be ${names.join(' and ')}`;
  }
  if (!bound.every((operand) => Object.keys(operand).sort().join() === 'allowAgentValue,kind,name' && typeof operand.allowAgentValue === 'boolean')) {
    return 'a bound value has a name and says whether an agent may give it';
  }
  if (!bound.every(({ name }) => isBoundName(name))) {
    return 'the name of a bound value has 1 to 64 letters, digits and underscores, and no digit first';
  }
  // Nothing is known of the bound value yet, so what is wrong now is the literal beside it.
  const literal = Object.values(operands).find((operand) => !isBoundOperand(operand)) as ConnectorLimitOperand | undefined;
  return literal === undefined ? null : connectorLimitViolation({ form, operands: { min: literal, max: literal } });
}

/**
 * The limit with values in place of its names. `valueOf` answers a list for
 * the operand of a `oneOf`. The values are not checked:
 * `connectorLimitViolation` says whether the limit may stand.
 */
export function limitWithValues(limit: DeclaredLimit, valueOf: (operand: BoundOperand, position: string) => ConnectorLimitValue | readonly ConnectorLimitValue[]): ConnectorLimit {
  if (isLiteralLimit(limit)) {
    return limit;
  }
  const { parameter, form, operands } = limit;
  const filled = Object.entries(operands).map(([position, operand]): readonly [string, unknown] => {
    if (!isBoundOperand(operand)) {
      return [position, operand];
    }
    const value = valueOf(operand, position);
    return typeof value === 'object' ? ['values', value.map(literalOf)] : [position, literalOf(value)];
  });
  return { parameter, form, operands: Object.fromEntries(filled) } as unknown as ConnectorLimit;
}

/** The names a limit takes, with what each value must be. The form is known to fit the parameter. */
export function boundUsesOf(limit: DeclaredLimit, type: LimitableType): readonly BoundUse[] {
  return boundOperandsOf(limit).map(({ name }) => ({ name, type, isList: limit.form === 'oneOf' }));
}

/** A name that one run uses with two types, which no value has. */
export function findTypeConflict(uses: readonly BoundUse[]): { readonly name: string; readonly types: readonly [BoundType, BoundType] } | null {
  for (const use of uses) {
    const other = uses.find(({ name, type, isList }) => name === use.name && (type !== use.type || isList !== use.isList));
    if (other !== undefined) {
      return { name: use.name, types: [use, other] };
    }
  }
  return null;
}

/** Such as `a number` or `a list of strings`. */
export function describeBoundType({ type, isList }: BoundType): string {
  return isList ? `a list of ${type}s` : `a ${type}`;
}

/** The limits of one entry in their one order, as `canonicalLimits` gives it to literals. */
export function canonicalDeclaredLimits(limits: readonly DeclaredLimit[]): readonly DeclaredLimit[] {
  return limits.map(canonicalLimit).sort((left, right) => (left.parameter < right.parameter ? -1 : 1));
}

function canonicalLimit(limit: DeclaredLimit): DeclaredLimit {
  if (isLiteralLimit(limit)) {
    return canonicalLimits([limit])[0];
  }
  const { parameter } = limit;
  switch (limit.form) {
    case 'fixed':
    case 'prefix':
      return { parameter, form: limit.form, operands: { value: canonicalBound(limit.operands.value) } };
    case 'oneOf':
      return { parameter, form: limit.form, operands: { list: canonicalBound(limit.operands.list) } };
    case 'range':
      return { parameter, form: limit.form, operands: { min: canonicalOperand(limit.operands.min), max: canonicalOperand(limit.operands.max) } };
  }
}

function canonicalOperand(operand: DeclaredOperand<number>): DeclaredOperand<number> {
  return operand.kind === 'bound' ? canonicalBound(operand) : { kind: 'literal', value: operand.value };
}

function canonicalBound({ name, allowAgentValue }: BoundOperand): BoundOperand {
  return { kind: 'bound', name, allowAgentValue };
}

function literalOf(value: ConnectorLimitValue): ConnectorLimitOperand {
  return { kind: 'literal', value };
}
