import { describe, expect, it } from 'vitest';

import { storeTableName } from '../store-table-name';

describe('storeTableName', () => {
  it('joins the site id, the store marker and the store name with dashes', () => {
    expect(storeTableName('wq7z2k9x4b8n1c6m3v5d0p2la', 'leads')).toBe('wq7z2k9x4b8n1c6m3v5d0p2la-store-leads');
    expect(storeTableName('site-1', 'contact-requests')).toBe('site-1-store-contact-requests');
  });

  it('is a pure string function: no trimming, no casing, no validation', () => {
    expect(storeTableName('', '')).toBe('-store-');
    expect(storeTableName('Site', 'Leads')).toBe('Site-store-Leads');
  });
});
