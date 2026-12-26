import { describe, expect, it } from 'vitest';

import { WaldeValidationError } from '@/sdk/domain/errors';
import { caseAddressOf } from '../case-address';
import type { CaseParams } from '../case-address';
import { executionOfAttempt } from '../walde-case-execution';
import { fileNameOfPath } from '../walde-case-file';

const RUN = '01JFW3Q8ZK9M2N4P6R8S0T1V3X';

describe('caseAddressOf', () => {
  it('names a case by its number or by its id', () => {
    expect(caseAddressOf('site-1', { reference: 1042 })).toEqual({ siteId: 'site-1', case: '1042' });
    expect(caseAddressOf('site-1', { id: RUN })).toEqual({ siteId: 'site-1', case: RUN });
  });

  it.each([
    ['neither', {}],
    ['both', { id: RUN, reference: 1 }],
    ['zero', { reference: 0 }],
    ['a negative number', { reference: -1 }],
    ['a fraction', { reference: 1.5 }],
    ['no number', { reference: Number.NaN }],
    ['a number too large to be exact', { reference: 2 ** 53 }],
    ['the number as a text', { reference: '1042' }],
    ['an empty id', { id: '' }],
    ['an id that is no text', { id: 1042 }],
  ])('refuses %s', (_name, params) => {
    expect(() => caseAddressOf('site-1', params as unknown as CaseParams)).toThrow(WaldeValidationError);
  });
});

describe('executionOfAttempt', () => {
  it('reads the run from the id of an attempt', () => {
    expect(executionOfAttempt(`${RUN}.createOrder.1.0.2`)).toBe(RUN);
  });

  it.each([RUN, `${RUN}.createOrder.1.0`, `${RUN}.createOrder.1.0.x`, 'run.createOrder.1.0.1', ''])('answers null for "%s"', (text) => {
    expect(executionOfAttempt(text)).toBeNull();
  });
});

describe('fileNameOfPath', () => {
  it.each([
    ['./invoice.pdf', 'invoice.pdf'],
    ['invoice.pdf', 'invoice.pdf'],
    ['/home/anna/in voice.pdf', 'in voice.pdf'],
    ['C:\\Users\\anna\\invoice.pdf', 'invoice.pdf'],
  ])('reads the name from "%s"', (path, name) => {
    expect(fileNameOfPath(path)).toBe(name);
  });
});
