import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { MakeWaldeWorkspace } from '@/sdk/make-walde-workspace';

describe('MakeWaldeWorkspace().whatsappTemplate().scaffold()', () => {
  let root: string;
  const scaffold = (name: string) => MakeWaldeWorkspace().whatsappTemplate({ name, path: root }).scaffold().resolve();
  const fileName = 'dev/cloud/src/templates/order-ready.ts';

  beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-scaffold-template-'));
  });

  afterEach(() => {
    fs.rmSync(root, { recursive: true, force: true });
  });

  it('writes a class without a text, so that no push sends Meta one that nobody wrote', async () => {
    expect((await scaffold('order-ready')).unwrap()).toEqual({ fileName, className: 'OrderReady' });
    const source = fs.readFileSync(path.join(root, fileName), 'utf8');
    expect(source).toContain('export class OrderReady extends WaldeWhatsAppTemplate {');
    expect(source).toContain('static readonly body = {};');
  });

  it('changes nothing when the file exists', async () => {
    fs.mkdirSync(path.dirname(path.join(root, fileName)), { recursive: true });
    fs.writeFileSync(path.join(root, fileName), 'mine');
    expect((await scaffold('order-ready')).unwrapErr()).toBe(`${fileName} already exists.`);
    expect(fs.readFileSync(path.join(root, fileName), 'utf8')).toBe('mine');
  });

  it.each(['OrderReady', 'order_ready', 'order-2', '24h-reminder', '', '../order-ready'])('refuses the name "%s", which no push would read back from its class', async (name) => {
    expect((await scaffold(name)).unwrapErr()).toContain(`received "${name}"`);
    expect(fs.readdirSync(root)).toEqual([]);
  });
});
