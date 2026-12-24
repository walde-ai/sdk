import { describe, expect, it } from 'vitest';

import { describeCustomPath, renderCloudApiCustomPaths } from '../cloud-api-custom-path';

describe('renderCloudApiCustomPaths', () => {
  it('prints one aligned row per API, sorted by name, with who may call it', () => {
    expect(renderCloudApiCustomPaths([
      describeCustomPath({ name: 'stripe-webhook', path: 'webhooks/stripe', auth: 'public' }),
      describeCustomPath({ name: 'order-status', path: 'orders/status', auth: 'required' }),
      describeCustomPath({ name: 'quote', path: 'quotes', auth: 'optional' }),
    ])).toBe([
      'Custom paths (3):',
      '  order-status    /_walde/api/orders/status    sign-in required',
      '  quote           /_walde/api/quotes           sign-in optional',
      '  stripe-webhook  /_walde/api/webhooks/stripe  public',
    ].join('\n'));
  });

  it('prints nothing without a custom path', () => {
    expect(renderCloudApiCustomPaths([])).toBe('');
  });
});
