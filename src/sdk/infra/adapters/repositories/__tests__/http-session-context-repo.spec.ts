import { describe, expect, it } from 'vitest';

import type { ApiClient } from '@/sdk/infra/adapters/api-client';
import { HttpSessionContextRepository } from '@/sdk/infra/adapters/repositories/http-session-context-repo';

const CONTEXT = { tenantDescription: 'A shop.', openerEmail: 'anna@example.com', user: { firstName: 'Anna', lastName: 'Rossi', language: 'it', description: '' } };
const SUPPORT = { name: 'Support', project: 'Shop', address: '@support', description: 'Answers questions about orders.' };

const ORDER = { workflow: 'order', siteId: 'site-1', title: 'Pizza order', place: 'Pizzeria Anna', description: 'Orders pizzas.', confirm: true, takesChanges: true };

const read = async (answer: unknown) => await new HttpSessionContextRepository({ get: async () => answer } as unknown as ApiClient).get();

describe('HttpSessionContextRepository', () => {
  it('answers the context as the API has it', async () => {
    const answer = { ...CONTEXT, businessAgents: [SUPPORT], workflows: [ORDER] };
    expect(await read(answer)).toEqual(answer);
  });

  it('has no agents and no workflows of the business from an API that does not name them yet', async () => {
    expect(await read(CONTEXT)).toEqual({ ...CONTEXT, businessAgents: [], workflows: [] });
  });

  it('knows of no change after the start from an API that does not say so yet', async () => {
    const { takesChanges: _notSent, ...before } = ORDER;
    expect((await read({ ...CONTEXT, workflows: [before] })).workflows).toEqual([{ ...ORDER, takesChanges: false }]);
  });
});
