import { expect, it } from 'vitest';

import { formatPhoneNumber } from '@/sdk/domain/entities/phone-number';

it.each([
  ['+390230561180', '+39 02 3056 1180'],
  ['+393471234567', '+39 347 123 4567'],
  ['+15551234567', '+1 555 123 4567'],
  ['+34612345678', '+34 612 345 678'],
  ['+35312345678', '+353 1234 5678'],
  ['+4930123456', '+49 3012 3456'],
  ['+39', '+39'],
  ['0230561180', '0230561180'],
])('groups %s as %s', (phoneNumber, grouped) => {
  expect(formatPhoneNumber(phoneNumber)).toBe(grouped);
});
