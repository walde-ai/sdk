declare const SEALED: unique symbol;

/** A handler that a subclass cannot replace: no function that one writes has the member. */
export type SealedHandler<TInput, TOutput> = ((input: TInput) => Promise<TOutput>) & { readonly [SEALED]: true };

/** Nobody type-checks a project before it runs, so a subclass must not replace the handler of its base class there either. */
export function sealHandler<TInput>(step: object, handler: (input: TInput) => Promise<unknown>): void {
  Object.defineProperty(step, 'handler', { value: handler });
}
