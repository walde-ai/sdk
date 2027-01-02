export interface PersonName {
  /** The empty text for none, as `lastName`. */
  readonly firstName: string;
  readonly lastName: string;
}

/** What Walde holds of the signed-in person in their account. */
export interface Me extends PersonName {
  readonly email: string;
}
