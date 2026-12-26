import type { ConnectorLimitForm, ConnectorLimitOperand, ConnectorLimitValue } from './connector-limit-rules';
import { type BoundOperand, type DeclaredLimitRule, isBoundOperand } from './declared-limit-rules';

export type { BoundOperand } from './declared-limit-rules';

export type LimitOperand<TValue extends ConnectorLimitValue = ConnectorLimitValue> = ConnectorLimitOperand<TValue>;

/** The brand of a limit. The symbol is registered globally, because a project's bundle and the CLI may each have a copy of the SDK. */
const PARAM_LIMIT_BRAND: unique symbol = Symbol.for('walde.param.limit');

/** One limit on a parameter, as `WaldeParam` returns it. The types say which form it has and which values the parameter must take. */
export interface ParamLimit<TForm extends ConnectorLimitForm = ConnectorLimitForm, TValue extends ConnectorLimitValue = ConnectorLimitValue> {
  readonly [PARAM_LIMIT_BRAND]: true;
  readonly form: TForm;
  readonly operands: Readonly<Record<string, LimitOperand<TValue> | BoundOperand | readonly LimitOperand<TValue>[]>>;
}

type Elementary<T> = NonNullable<T> extends readonly (infer TElement)[] ? NonNullable<TElement> : NonNullable<T>;

/** The type under a brand of the schema, whose values a developer writes without it. Other types stay, such as those of an enum. */
type Unbranded<T, TBase> = [Exclude<keyof T, keyof TBase>] extends [never] ? T : TBase;

/** The limits that fit the type of a parameter, or of its elements. */
type LimitOf<T> =
  0 extends 1 & T ? ParamLimit
    : [T] extends [never] ? never
      : [T] extends [string] ? ParamLimit<'fixed' | 'oneOf', Unbranded<T, string>> | ParamLimit<'prefix', string>
        : [T] extends [number] ? ParamLimit<'fixed' | 'oneOf', Unbranded<T, number>> | ParamLimit<'range', number>
          : [T] extends [boolean] ? ParamLimit<'fixed' | 'oneOf', Unbranded<T, boolean>>
            : never;

/** A name that the schema declares, without the index signature of a loose object, which allows every name. */
type Declared<TParameter> = string extends TParameter ? never : number extends TParameter ? never : symbol extends TParameter ? never : TParameter;

type LimitsOfDeclared<TInput> = { readonly [TParameter in keyof TInput as Declared<TParameter>]?: LimitOf<Elementary<TInput[TParameter]>> };

/** The limits of a tool's parameters, at most one for each. A tool that declares none takes no limit. */
export type ParamLimits<TInput> = [keyof LimitsOfDeclared<TInput>] extends [never] ? Readonly<Record<string, never>> : LimitsOfDeclared<TInput>;

function literal<TValue extends ConnectorLimitValue>(value: TValue): LimitOperand<TValue> {
  return Object.freeze({ kind: 'literal', value });
}

/** A value of the code as a literal, and a bound one as it is. */
function operandOf<TValue extends ConnectorLimitValue>(value: TValue | BoundOperand): LimitOperand<TValue> | BoundOperand {
  return isBoundOperand(value) ? value : literal(value);
}

function limitOf<TForm extends ConnectorLimitForm, TValue extends ConnectorLimitValue>(form: TForm, operands: ParamLimit<TForm, TValue>['operands']): ParamLimit<TForm, TValue> {
  return Object.freeze({ [PARAM_LIMIT_BRAND]: true as const, form, operands: Object.freeze(operands) });
}

/**
 * What a call of a connector's tool may contain, as the second argument of
 * `allow` takes it: `{ amount: WaldeParam.range({ min: 1, max: 500 }) }`.
 *
 * On a parameter that is an array, every element must pass, and an empty array
 * never does. The push checks the values, because it knows the parameter.
 */
export class WaldeParam {
  private constructor() {}

  /**
   * A value that is not known yet, in the place of one of a limit. In a step it
   * is the field of the step's input with this name, read when the run starts.
   * The agent does not choose it, and the limit does not tell it.
   *
   * The push refuses a value that an agent of the workflow writes, because a
   * model would choose its own limit. `allowAgentValue: true` accepts that.
   */
  static bound(name: string, { allowAgentValue }: { readonly allowAgentValue: boolean } = { allowAgentValue: false }): BoundOperand {
    return Object.freeze({ kind: 'bound', name, allowAgentValue });
  }

  /** Exactly this value. */
  static fixed(value: BoundOperand): ParamLimit<'fixed', never>;
  static fixed<const TValue extends ConnectorLimitValue>(value: TValue): ParamLimit<'fixed', TValue>;
  static fixed(value: ConnectorLimitValue | BoundOperand): ParamLimit<'fixed'> {
    return limitOf('fixed', { value: operandOf(value) });
  }

  /** One of 1 to 100 different values, or of a bound list of them. */
  static oneOf(list: BoundOperand): ParamLimit<'oneOf', never>;
  static oneOf<const TValue extends ConnectorLimitValue>(values: readonly TValue[]): ParamLimit<'oneOf', TValue>;
  static oneOf(values: readonly ConnectorLimitValue[] | BoundOperand): ParamLimit<'oneOf'> {
    if (isBoundOperand(values)) {
      return limitOf('oneOf', { list: values });
    }
    return limitOf('oneOf', { values: Object.freeze([...values].map(literal)) });
  }

  /**
   * A text that starts with this one. It compares characters and knows nothing
   * of paths or addresses: `acme/../other` starts with `acme/`, and
   * `https://a.com.evil` with `https://a.com`, so end an address with `/`.
   */
  static prefix(text: string | BoundOperand): ParamLimit<'prefix', string> {
    return limitOf('prefix', { value: operandOf(text) });
  }

  /** A number from `min` to `max`, both included. */
  static range({ min, max }: { readonly min: number | BoundOperand; readonly max: number | BoundOperand }): ParamLimit<'range', number> {
    return limitOf('range', { min: operandOf(min), max: operandOf(max) });
  }
}

/** Whether a value is a limit that `WaldeParam` returned. */
export function isParamLimit(value: unknown): value is ParamLimit {
  return typeof value === 'object' && value !== null && (value as { [PARAM_LIMIT_BRAND]?: unknown })[PARAM_LIMIT_BRAND] === true;
}

/** The limit as data. Its values are still those the developer wrote: `declaredLimitViolation` says whether they are valid. */
export function ruleOfLimit({ form, operands }: ParamLimit): DeclaredLimitRule {
  return { form, operands } as unknown as DeclaredLimitRule;
}
