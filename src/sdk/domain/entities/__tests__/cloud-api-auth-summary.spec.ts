import { describe, expect, it } from 'vitest';

import { PUBLIC_CLOUD_API_AUTH_RULE } from '../cloud-api-auth-rule';
import {
  EMPTY_CLOUD_API_AUTH_SUMMARY,
  buildCloudApiAuthSummary,
  renderAuthSummary,
} from '../cloud-api-auth-summary';

describe('buildCloudApiAuthSummary and renderAuthSummary', () => {
  it('returns empty summary and empty string when the project has no user pools', () => {
    const summary = buildCloudApiAuthSummary({
      defaultPool: '',
      apis: [{ name: 'submit-contact-form', auth: PUBLIC_CLOUD_API_AUTH_RULE }],
    });
    expect(summary).toEqual(EMPTY_CLOUD_API_AUTH_SUMMARY);
    expect(renderAuthSummary(summary)).toBe('');
  });

  it('renders the three aligned lines sorted by name, matching the Contracts layout', () => {
    const summary = buildCloudApiAuthSummary({
      defaultPool: 'users',
      apis: [
        {
          name: 'invite-editor',
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'groups-any', values: ['admin'] }],
          },
        },
        {
          name: 'submit-contact-form',
          auth: PUBLIC_CLOUD_API_AUTH_RULE,
        },
        {
          name: 'get-my-cart',
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
          },
        },
        {
          name: 'get-catalog',
          auth: {
            mode: 'optional',
            branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
          },
        },
        {
          name: 'delete-comment',
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'groups-any', values: ['admin'] }],
          },
        },
      ],
    });

    expect(renderAuthSummary(summary)).toBe(
      [
        'Auth summary (users):',
        '  Public (1):        submit-contact-form',
        '  Authenticated (2): get-catalog (optional), get-my-cart',
        '  Restricted (2):    delete-comment (groups: admin), invite-editor (groups: admin)',
      ].join('\n'),
    );
  });

  it('omits empty categories', () => {
    const summary = buildCloudApiAuthSummary({
      defaultPool: 'users',
      apis: [
        {
          name: 'get-profile',
          auth: {
            mode: 'required',
            branches: [{ pool: 'users', rule: 'signed-in', values: [] }],
          },
        },
      ],
    });

    expect(renderAuthSummary(summary)).toBe(
      ['Auth summary (users):', '  Authenticated (1): get-profile'].join('\n'),
    );
  });

  it('renders pool prefixes for non-default pools, allGroups, users count, and multi-branch anyOf', () => {
    const summary = buildCloudApiAuthSummary({
      defaultPool: 'customers',
      apis: [
        {
          name: 'get-staff-catalog',
          auth: {
            mode: 'optional',
            branches: [{ pool: 'staff', rule: 'signed-in', values: [] }],
          },
        },
        {
          name: 'get-staff-home',
          auth: {
            mode: 'required',
            branches: [{ pool: 'staff', rule: 'signed-in', values: [] }],
          },
        },
        {
          name: 'get-ticket',
          auth: {
            mode: 'required',
            branches: [
              { pool: 'customers', rule: 'signed-in', values: [] },
              { pool: 'staff', rule: 'groups-any', values: ['support'] },
            ],
          },
        },
        {
          name: 'publish-post',
          auth: {
            mode: 'required',
            branches: [{ pool: 'customers', rule: 'groups-all', values: ['editor', 'publisher'] }],
          },
        },
        {
          name: 'run-export',
          auth: {
            mode: 'required',
            branches: [{ pool: 'customers', rule: 'users', values: ['a@acme.com', 'b@acme.com'] }],
          },
        },
      ],
    });

    expect(renderAuthSummary(summary)).toBe(
      [
        'Auth summary (customers):',
        '  Authenticated (2): get-staff-catalog (staff, optional), get-staff-home (staff)',
        '  Restricted (3):    get-ticket (signed in or staff groups: support), publish-post (all groups: editor, publisher), run-export (users: 2)',
      ].join('\n'),
    );
  });
});
