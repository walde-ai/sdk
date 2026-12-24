import { describe, expect, it } from 'vitest';

import { isLocalDevCaller } from '../is-local-dev-caller';

const from = (remoteAddress: string | undefined, header?: string, host: string | undefined = '127.0.0.1:3001'): boolean =>
  isLocalDevCaller({ headers: { host, ...(header === undefined ? {} : { 'x-walde-dev': header }) }, socket: { remoteAddress } });

describe('isLocalDevCaller', () => {
  it.each(['127.0.0.1', '127.8.9.1', '::1', '::ffff:127.0.0.1'])('accepts %s with the header', (address) => {
    expect(from(address, '1')).toBe(true);
  });

  it.each(['192.168.1.20', '::ffff:10.0.0.4', 'fe80::1', '127.0.0.1.example', undefined])('refuses %s', (address) => {
    expect(from(address, '1')).toBe(false);
  });

  it.each(['localhost', 'localhost:3001', 'LOCALHOST:3001', '127.0.0.1:3001', '[::1]:3001', '[::1]'])('accepts the host %s', (host) => {
    expect(from('127.0.0.1', '1', host)).toBe(true);
  });

  it.each(['evil.example:3001', 'localhost.evil.example', '127.0.0.1.evil.example:3001', '192.168.1.20:3001', ''])('refuses the host "%s" from a loopback address', (host) => {
    expect(from('127.0.0.1', '1', host)).toBe(false);
  });

  it('refuses a request without a host', () => {
    expect(isLocalDevCaller({ headers: { 'x-walde-dev': '1' }, socket: { remoteAddress: '127.0.0.1' } })).toBe(false);
  });

  it('refuses a loopback caller without the header, or with another value', () => {
    expect(from('127.0.0.1')).toBe(false);
    expect(from('127.0.0.1', 'true')).toBe(false);
  });
});
