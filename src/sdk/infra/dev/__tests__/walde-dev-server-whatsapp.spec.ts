import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { WaldeConfigurationError, WaldeValidationError } from '@/sdk/domain/errors';
import { LOCAL_WHATSAPP_ROUTE, LocalWhatsAppHttpClient } from '@/sdk/infra/adapters/local-whatsapp-http-client';
import { LocalWhatsAppFuture } from '@/sdk/infra/futures/local-whatsapp-future';
import { WaldeDevServer } from '../walde-dev-server';
import { freePort } from './free-port';

/** The SDK's public entry, by absolute path: a task file outside the package imports it from here. */
const SDK_ENTRY = path.resolve(__dirname, '../../../../node.ts');

const ANSWER = `
import { WaldeTask, WaldeTrigger, WaldeWhatsApp } from '${SDK_ENTRY}';
import type { EventTriggerSource, WaldeWhatsAppCustomerMessage } from '${SDK_ENTRY}';

export class AnswerCustomer extends WaldeTask<WaldeWhatsAppCustomerMessage, void, EventTriggerSource<WaldeWhatsAppCustomerMessage>> {
  readonly inputSchema = WaldeWhatsApp.Message.payload;
  readonly triggers = [WaldeTrigger.event('on-whatsapp', WaldeWhatsApp.Message)];
  readonly permissions = [WaldeWhatsApp.grant().send()] as const;

  async handler(message: WaldeWhatsAppCustomerMessage): Promise<void> {
    const whatsapp = this.cloud().whatsapp({ number: message.number.identifier });
    (await whatsapp.to(message.customer.id).text('You wrote: ' + message.text).resolve()).unwrap();
  }
}`;

const HELLO = { from: '+393335550123', to: 'default', text: 'Hello', buttonId: null, file: null };

describe('WaldeDevServer: WhatsApp', () => {
  let root: string;
  let port: number;
  let server: WaldeDevServer | null = null;
  const lines: string[] = [];

  // The first load of the SDK's entry takes seconds, and belongs to no test.
  beforeAll(async () => {
    await import(SDK_ENTRY);
  }, 60_000);

  beforeEach(async () => {
    lines.length = 0;
    vi.spyOn(console, 'log').mockImplementation((line: string) => { lines.push(line); });
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-dev-server-whatsapp-'));
    fs.mkdirSync(path.join(root, 'dev/cloud/src/tasks'), { recursive: true });
    port = await freePort();
  });
  afterEach(async () => {
    await server?.stop();
    server = null;
    fs.rmSync(root, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  const start = async (tasks: Readonly<Record<string, string>>): Promise<void> => {
    const cloud = path.join(root, 'dev/cloud');
    for (const [name, source] of Object.entries(tasks)) fs.writeFileSync(path.join(cloud, 'src/tasks', name), source);
    server = new WaldeDevServer({
      port,
      tasksDirectories: [path.join(cloud, 'src/tasks'), path.join(cloud, 'src/apis')],
      storesDirectory: path.join(cloud, 'src/stores'),
      userPoolsDirectory: path.join(cloud, 'src/user-pools'),
      localStoreRoot: path.join(cloud, '.walde/stores'),
      localUserPoolRoot: path.join(cloud, '.walde/user-pools'),
      environmentFile: path.join(cloud, '.env.local'),
    });
    await server.start();
  };
  const receive = async (message = HELLO) => await new LocalWhatsAppFuture({ port }, new LocalWhatsAppHttpClient({ baseUrl: `http://127.0.0.1:${port}`, fetchImpl: fetch })).receive(message).resolve();

  it('gives the message to the task, whose answer is a line of the terminal', async () => {
    await start({ 'answer-customer.ts': ANSWER });
    const { delivered } = (await receive()).unwrap();
    expect(delivered).toMatchObject([{ task: 'answer-customer', triggerId: 'on-whatsapp', outcome: { kind: 'succeeded' } }]);
    expect(lines.filter((line) => line.startsWith('[whatsapp]'))).toEqual(['[whatsapp] +393335550123 -> "Hello"', '[whatsapp] +393335550123 <- "You wrote: Hello"']);
    expect(lines.join('\n')).toContain('receive: walde whatsapp receive "Hello" --from +393335550123');
  });

  it('says so when no task receives the messages, when the message is wrong, and when nothing runs', async () => {
    const stopped = (await receive()).unwrapErr();
    expect(stopped).toBeInstanceOf(WaldeConfigurationError);
    await start({});
    const unheard = (await receive()).unwrapErr();
    expect(unheard).toBeInstanceOf(WaldeValidationError);
    expect(unheard.message).toBe('no task receives WhatsApp messages.');
    await server!.stop();
    port = await freePort();
    await start({ 'answer-customer.ts': ANSWER });
    expect((await receive({ ...HELLO, from: '333' })).unwrapErr().message).toContain('"333" is not a phone number');
  });

  it('answers no page of a browser', async () => {
    await start({ 'answer-customer.ts': ANSWER });
    const answer = await fetch(`http://127.0.0.1:${port}${LOCAL_WHATSAPP_ROUTE}`, { method: 'POST', body: JSON.stringify(HELLO) });
    expect(answer.status).toBe(403);
    expect(answer.headers.get('access-control-allow-origin')).toBeNull();
    expect(lines.some((line) => line.startsWith('[whatsapp]'))).toBe(false);
  });
});
