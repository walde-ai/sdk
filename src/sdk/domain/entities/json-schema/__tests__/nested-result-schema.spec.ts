import { readFileSync } from 'node:fs';
import { join } from 'node:path';

import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import { exportJsonSchema } from '../export-json-schema';

/** The result of an agent step with every shape a workflow asks for: objects in lists, an object in an object, and choices. */
const RESULT = z.object({
  kind: z.enum(['order', 'question', 'unclear']),
  items: z.array(z.object({ sku: z.string(), quantity: z.number().int().positive(), options: z.array(z.enum(['gift', 'express'])) })),
  customer: z.object({ name: z.string().nullable(), address: z.object({ city: z.string(), country: z.enum(['DE', 'IT', 'GB']) }) }),
  reason: z.string().describe('One sentence that says why you chose this kind.'),
});

describe('the schema of a nested result', () => {
  // `nested-result-contract.test.ts` posts the file to every model provider, so it has to stay what a push exports.
  it('is the one that the providers are asked about', () => {
    const fixture = JSON.parse(readFileSync(join(__dirname, 'fixtures', 'nested-result.json'), 'utf8')) as object;
    expect(exportJsonSchema(RESULT, 'input', 'strict')).toEqual({ kind: 'exported', schema: fixture, warnings: [] });
  });
});
