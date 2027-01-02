/** Anything that looks like a key or a signing secret. Stripe repeats the key in some of its sentences, with only its middle masked. */
const SECRET_TEXT = /\b(?:sk|rk|pk|whsec)_[A-Za-z0-9_*]+/g;

/** What Stripe wrote of a failure, without the keys in it. */
export function withoutStripeSecrets(text: string): string {
  return text.replaceAll(SECRET_TEXT, '[key]');
}
