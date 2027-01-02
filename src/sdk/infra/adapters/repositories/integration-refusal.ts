/** A refusal of an integration's route, or of one on the people of the account, on their linked accounts, on those of a site's user, or on the person's own record: `metadata.error` is `<integration>/<reason>: <sentence>`. */
export interface IntegrationRefusal {
  readonly reason: string;
  /** The sentence, or the whole text when the route wrote none. */
  readonly message: string;
  readonly details: { readonly statusCode: number | undefined; readonly code: string };
}

/** The refusal a failed request carries, or `null` for any other failure. */
export function readIntegrationRefusal(error: unknown, integration: 'github' | 'linked-account' | 'me' | 'member' | 'site-user-account' | 'stripe' | 'whatsapp'): IntegrationRefusal | null {
  const details = (error as { details?: { statusCode?: unknown; response?: unknown } } | null)?.details;
  const text = (details?.response as { metadata?: { error?: unknown } } | null | undefined)?.metadata?.error;
  if (typeof text !== 'string') return null;
  const match = /^([a-z-]+)\/([a-z0-9-]+)(?::\s*([\s\S]*))?$/.exec(text);
  const [, owner, reason, sentence = ''] = match ?? [];
  if (owner !== integration || reason === undefined) return null;
  return {
    reason,
    message: sentence.trim() === '' ? text : sentence.trim(),
    details: { statusCode: typeof details?.statusCode === 'number' ? details.statusCode : undefined, code: `${integration}/${reason}` },
  };
}
