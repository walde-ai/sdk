import { WaldeUsageError } from '@/sdk/domain/errors';

/** The refusal of a call on Stripe by code that no deployed task of a site runs, such as a test or a script. */
export function stripeNotAvailable(): WaldeUsageError {
  return new WaldeUsageError('Stripe is not available here. Push this task, and call it on the site.');
}

/** The refusal of a call on Stripe by a tool that an agent runs. */
export function stripeNotForAgents(): WaldeUsageError {
  return new WaldeUsageError('A tool of an agent cannot use the Stripe account of the stage. Call Stripe from a task or an API.');
}
