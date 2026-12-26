import type { WaldeCaseEvent } from './walde-case-event';

/** A page of a list. */
export interface WaldeCasePage<Item> {
  readonly items: readonly Item[];
  /** The `cursor` of the next page, or empty at the end. A page can be empty and still have it. */
  readonly nextCursor: string;
}

/** A page of the log of a case. */
export interface WaldeCaseEventPage extends WaldeCasePage<WaldeCaseEvent> {
  /**
   * The `cursor` to send later, for the events added since. The answer
   * repeats the events of the last minute, so drop the ids that you have.
   * Empty for the order `newest`.
   */
  readonly followCursor: string;
}
