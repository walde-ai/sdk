import { afterEach, describe, expect, it, vi } from 'vitest';

import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeInput } from '@/sdk/domain/entities/task-input';
import { WaldeConfigurationError } from '@/sdk/domain/errors';
import { createTaskHandler } from '@/sdk/infra/lambda/walde-task-handler';
import { deployedTaskSite } from '@/sdk/infra/runtime/deployed-task-site';

class Checkout extends WaldeApi<undefined, { returnTo: string }> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<{ returnTo: string }> {
    return { returnTo: `${this.context.site.url}/thanks` };
  }
}

class NeverAsks extends WaldeApi<undefined, { ok: boolean }> {
  readonly inputSchema = WaldeInput.none();

  async handler(): Promise<{ ok: boolean }> {
    return { ok: this.context.site !== undefined };
  }
}

const REQUEST = {
  rawPath: '/_walde/api/checkout',
  routeKey: 'GET /_walde/api/checkout',
  headers: {},
  requestContext: { requestId: 'r-1', http: { method: 'GET', path: '/_walde/api/checkout', sourceIp: '203.0.113.7', userAgent: 'test' } },
};

describe('the stage of a deployed task', () => {
  afterEach(() => {
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  async function answerOf(task: Checkout | NeverAsks): Promise<{ statusCode: number; payload: unknown }> {
    const lines = vi.spyOn(process.stdout, 'write').mockReturnValue(true);
    const logs = vi.spyOn(console, 'log').mockReturnValue(undefined);
    const answer = (await createTaskHandler(task, { taskName: 'checkout', defaultTaskKind: 'api', userPools: [] }).handle(REQUEST)) as { statusCode: number; body: string };
    lines.mockRestore();
    logs.mockRestore();
    return { statusCode: answer.statusCode, payload: (JSON.parse(answer.body) as { payload: unknown }).payload };
  }

  it('is the address that Walde wrote into the environment', async () => {
    vi.stubEnv('WALDE_SITE_URL', 'https://shop.example.com');

    expect(await answerOf(new Checkout())).toEqual({ statusCode: 200, payload: { returnTo: 'https://shop.example.com/thanks' } });
  });

  it.each([undefined, ''])('lets a task run that never asks for its address when the variable is %j', async (value) => {
    vi.stubEnv('WALDE_SITE_URL', value);

    expect(await answerOf(new NeverAsks())).toMatchObject({ statusCode: 200, payload: { ok: true } });
    expect((await answerOf(new Checkout())).statusCode).toBe(500);
  });

  it.each([undefined, ''])('says to push the site again when the variable is %j', (value) => {
    const site = deployedTaskSite(() => value);

    expect(() => site.url).toThrow(WaldeConfigurationError);
    expect(() => site.url).toThrow('This task does not know the address of its site, because WALDE_SITE_URL is not set. Push the site again with walde push.');
  });
});
