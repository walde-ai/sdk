/** The key in the metadata of an object that names the site whose code created it. */
export const STRIPE_SITE_KEY = 'walde_site';

/** The most keys that Stripe keeps on an object. */
const MAX_METADATA_KEYS = 50;

/** The creations whose object takes metadata, as the list of the supported requests writes them. */
const MARKED_CREATIONS: ReadonlySet<string> = new Set([
  'POST /v1/billing_portal/configurations',
  'POST /v1/checkout/sessions',
  'POST /v1/coupons',
  'POST /v1/credit_notes',
  'POST /v1/customers',
  'POST /v1/invoiceitems',
  'POST /v1/invoices',
  'POST /v1/payment_intents',
  'POST /v1/payment_links',
  'POST /v1/payment_methods',
  'POST /v1/prices',
  'POST /v1/products',
  'POST /v1/promotion_codes',
  'POST /v1/refunds',
  'POST /v1/setup_intents',
  'POST /v1/shipping_rates',
  'POST /v1/subscription_items',
  'POST /v1/subscription_schedules',
  'POST /v1/subscriptions',
  'POST /v1/tax_rates',
]);

/** What a checkout session creates, by its mode. Stripe does not copy the metadata of the session to it. */
const CREATED_BY_SESSION: Readonly<Record<string, string>> = {
  payment: 'payment_intent_data',
  subscription: 'subscription_data',
  setup: 'setup_intent_data',
};

/**
 * The body with the site's id in the metadata of what it creates, so that a
 * task that hears of the object knows whether its own site made it. A value
 * that the code set stays, and metadata without a free key stays as it is.
 */
export function markStripeRequest({ template, body, siteId }: { readonly template: string; readonly body: string; readonly siteId: string }): string {
  if (!MARKED_CREATIONS.has(template)) {
    return body;
  }
  const parameters = new URLSearchParams(body);
  mark(parameters, { metadata: 'metadata', siteId });
  if (template === 'POST /v1/checkout/sessions') {
    const mode = parameters.get('mode') ?? '';
    if (Object.hasOwn(CREATED_BY_SESSION, mode)) {
      mark(parameters, { metadata: `${CREATED_BY_SESSION[mode]}[metadata]`, siteId });
    }
  }
  return parameters.toString();
}

function mark(parameters: URLSearchParams, { metadata, siteId }: { readonly metadata: string; readonly siteId: string }): void {
  const key = `${metadata}[${STRIPE_SITE_KEY}]`;
  const names = [...parameters.keys()];
  const count = new Set(names.filter((name) => name.startsWith(`${metadata}[`))).size;
  // `metadata=` alone empties the metadata, and Stripe refuses it beside a key.
  if (names.includes(key) || names.includes(metadata) || count >= MAX_METADATA_KEYS) {
    return;
  }
  parameters.set(key, siteId);
}
