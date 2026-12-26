/** What one page of a list is asked for with. */
export interface ListPageInput {
  /** 1 to 100, 50 when it is absent. */
  readonly limit?: number;
  /** The `cursor` of the page before. Absent or empty is the first page. */
  readonly cursor?: string;
  /** Text to search for, in any letter case. */
  readonly query?: string;
}

const DEFAULT_LIMIT = 50;

/** The query string of a page. It always names the limit, because `GET /v1/chats` answers a page only to a call that names a parameter. */
export function listPageQueryOf({ limit = DEFAULT_LIMIT, cursor = '', query = '' }: ListPageInput): string {
  return new URLSearchParams({ limit: String(limit), cursor, query }).toString();
}
