import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { FileSystemScaffoldingRepo } from '@/sdk/infra/adapters/filesystem/file-system-scaffolding-repo';
import { ScaffoldFeed, type ScaffoldFeedParams } from '../workspace/scaffold-feed';

/**
 * `walde feed create` scaffolds a feed through this interactor (spec
 * issues/2026-12-22-walde-reactivity spec-03): one of four forms under
 * `dev/cloud/src/feeds`, and the registries the frontend's
 * `walde.feed('<name>')` is typed from. That each form compiles and passes
 * the push is tested in `scaffold-feed-forms.spec.ts`.
 */
describe('ScaffoldFeed', () => {
  let targetPath: string;
  let interactor: ScaffoldFeed;

  beforeEach(() => {
    targetPath = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-feed-'));
    interactor = new ScaffoldFeed(new FileSystemScaffoldingRepo());
  });

  afterEach(() => {
    fs.rmSync(targetPath, { recursive: true, force: true });
  });

  function read(relativePath: string): string {
    return fs.readFileSync(path.join(targetPath, relativePath), 'utf8');
  }

  function write(relativePath: string, content: string): void {
    const filePath = path.join(targetPath, relativePath);
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content);
  }

  function declarePool(name: string): void {
    write(`dev/cloud/src/user-pools/${name}.ts`, '// a user pool');
  }

  async function scaffold(params: Partial<ScaffoldFeedParams>) {
    return await interactor.execute({ name: 'OrderStatus', targetPath, audience: { kind: 'public' }, params: [], ...params });
  }

  it('writes a private feed with parameters, whose check refuses everyone until its author writes it', async () => {
    declarePool('customers');
    const created = await scaffold({ audience: { kind: 'pool', name: 'customers' }, params: ['orderId'] });

    expect(created.unwrap()).toEqual({ fileName: 'dev/cloud/src/feeds/order-status.ts', className: 'OrderStatus' });
    expect(read('dev/cloud/src/feeds/order-status.ts')).toBe(`import { WaldeAuth, WaldeFeed } from '@walde.ai/sdk';
import { z } from 'zod';
import { CustomersUserPool } from '../user-pools/customers';

export class OrderStatus extends WaldeFeed {
  readonly params = z.object({ orderId: z.string() });
  // TODO: declare what a message carries.
  readonly message = z.strictObject({});
  readonly auth = WaldeAuth.pool(CustomersUserPool);

  // TODO: return true when this user may listen with these parameters:
  // async authorize({ user, params }: WaldeFeedSubscriber<this>): Promise<boolean>
  async authorize(): Promise<boolean> {
    return false;
  }
}
`);
  });

  it('writes a private feed without parameters, which needs no check', async () => {
    declarePool('north-staff');
    (await scaffold({ name: 'TeamNews', audience: { kind: 'pool', name: 'north-staff' } })).unwrap();

    expect(read('dev/cloud/src/feeds/team-news.ts')).toBe(`import { WaldeAuth, WaldeFeed, WaldeInput } from '@walde.ai/sdk';
import { z } from 'zod';
import { NorthStaffUserPool } from '../user-pools/north-staff';

export class TeamNews extends WaldeFeed {
  readonly params = WaldeInput.none();
  // TODO: declare what a message carries.
  readonly message = z.strictObject({});
  readonly auth = WaldeAuth.pool(NorthStaffUserPool);
}
`);
  });

  it('writes a public feed with and without parameters', async () => {
    (await scaffold({ name: 'Announcements' })).unwrap();
    (await scaffold({ name: 'LivePrices', params: ['symbol', 'currency'] })).unwrap();

    expect(read('dev/cloud/src/feeds/announcements.ts')).toBe(`import { WaldeAuth, WaldeFeed, WaldeInput } from '@walde.ai/sdk';
import { z } from 'zod';

export class Announcements extends WaldeFeed {
  readonly params = WaldeInput.none();
  // TODO: declare what a message carries.
  readonly message = z.strictObject({});
  readonly auth = WaldeAuth.public();
}
`);
    expect(read('dev/cloud/src/feeds/live-prices.ts')).toContain('  readonly params = z.object({ symbol: z.string(), currency: z.string() });\n');
    expect(read('dev/cloud/src/feeds/live-prices.ts')).not.toContain('authorize');
  });

  it('names every feed of the directory in both registries', async () => {
    write('dev/cloud/src/feeds/index.ts', '');
    (await scaffold({ name: 'LivePrices' })).unwrap();
    (await scaffold({ name: 'Announcements' })).unwrap();

    const registry = read('dev/cloud/src/walde-feeds-registry.ts');
    expect(registry).toContain("      'announcements': typeof Announcements;\n      'live-prices': typeof LivePrices;\n");
    expect(read('dev/ui/types/walde-cloud-api/index.d.ts')).toContain("import type { LivePrices } from '../../../cloud/src/feeds/live-prices';");
  });

  it('adds zod to the cloud package when it is missing, and leaves another version alone', async () => {
    write('dev/cloud/package.json', '{"name":"cloud","dependencies":{"@walde.ai/sdk":"^1"}}');
    (await scaffold({ name: 'Announcements' })).unwrap();
    expect(JSON.parse(read('dev/cloud/package.json'))).toEqual({ name: 'cloud', dependencies: { '@walde.ai/sdk': '^1', zod: '^4' } });

    write('dev/cloud/package.json', '{"dependencies":{"zod":"^3.25"}}');
    (await scaffold({ name: 'LivePrices' })).unwrap();
    expect(read('dev/cloud/package.json')).toBe('{"dependencies":{"zod":"^3.25"}}');
  });

  describe('a refusal, which writes nothing', () => {
    const nameRefusal = (received: string): string => `walde feed create requires --name to be the feed's PascalCase name of at most 50 characters (OrderStatus); received "${received}".`;

    it.each(['order status', 'orderStatus', '', 'Order-Status', `O${'a'.repeat(50)}`])('refuses the name "%s"', async (name) => {
      expect((await scaffold({ name })).unwrapErr()).toBe(nameRefusal(name));
      expect(fs.readdirSync(targetPath)).toEqual([]);
    });

    it('takes a name of 50 characters', async () => {
      expect((await scaffold({ name: `O${'a'.repeat(49)}` })).isOk()).toBe(true);
    });

    it.each(['order-id', '1st', '', 'order_id', 'ordér'])('refuses the parameter "%s"', async (param) => {
      expect((await scaffold({ params: ['region', param] })).unwrapErr())
        .toBe(`A parameter name starts with a letter and continues with letters and digits; received "${param}".`);
      expect(fs.readdirSync(targetPath)).toEqual([]);
    });

    it('refuses a parameter given twice', async () => {
      expect((await scaffold({ params: ['orderId', 'orderId'] })).unwrapErr()).toBe('The parameter "orderId" is given twice.');
    });

    it('refuses a pool the project does not declare, and names those it does', async () => {
      const refused = async (): Promise<string> => (await scaffold({ audience: { kind: 'pool', name: 'clients' } })).unwrapErr();
      expect(await refused()).toBe("This project declares no user pool named 'clients'. It declares none.");
      declarePool('staff');
      declarePool('customers');
      expect(await refused()).toBe("This project declares no user pool named 'clients'. Pools: customers, staff.");
      expect(fs.existsSync(path.join(targetPath, 'dev/cloud/src/feeds'))).toBe(false);
    });

    it('never overwrites a file', async () => {
      write('dev/cloud/src/feeds/order-status.ts', '// mine');
      write('dev/cloud/package.json', '{}');
      expect((await scaffold({})).unwrapErr()).toBe('dev/cloud/src/feeds/order-status.ts already exists.');
      expect(read('dev/cloud/src/feeds/order-status.ts')).toBe('// mine');
      expect(read('dev/cloud/package.json')).toBe('{}');
    });

    it('writes no feed when the cloud package cannot be read', async () => {
      write('dev/cloud/package.json', 'not json');
      expect((await scaffold({})).unwrapErr()).toBe('Failed to parse dev/cloud/package.json as JSON; cannot ensure the zod dependency.');
      expect(fs.existsSync(path.join(targetPath, 'dev/cloud/src/feeds'))).toBe(false);
    });
  });
});
