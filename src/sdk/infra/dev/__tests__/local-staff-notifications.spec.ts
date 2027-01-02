import { describe, expect, it } from 'vitest';

import { LocalStaffNotifications } from '../local-staff-notifications';

describe('LocalStaffNotifications', () => {
  const lines: string[] = [];
  const staff = new LocalStaffNotifications({ newId: () => '1', print: (line) => { lines.push(line); } }).create();

  it('shows the notification in the terminal, and tells nobody', async () => {
    lines.length = 0;
    expect(await staff.notify({ title: 'Import stopped', body: 'One column is new.', caseId: null, key: 'key.0' })).toEqual({ notificationId: 'local-1' });
    await staff.notify({ title: 'Import stopped', body: 'One column is new.', caseId: 'case-1', key: 'key.1' });
    expect(lines).toEqual([
      '[walde staff] "Import stopped"',
      '              One column is new.',
      '[walde staff] "Import stopped" case case-1',
      '              One column is new.',
    ]);
  });

  it('lets no text of the task write a line or a colour of its own', async () => {
    lines.length = 0;
    await staff.notify({ title: 'Import\u001b[31m stopped', body: 'One column\n[walde staff] "Import done"', caseId: null, key: 'key.0' });
    expect(lines).toHaveLength(2);
    expect(lines.join('')).not.toMatch(/[\u001b\n]/);
  });
});
