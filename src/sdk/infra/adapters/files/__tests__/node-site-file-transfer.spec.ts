import * as fs from 'fs';
import * as http from 'http';
import type { AddressInfo } from 'net';
import * as os from 'os';
import * as path from 'path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { WaldeLocalError, WaldeNetworkError, WaldeValidationError } from '@/sdk/domain/errors';
import { NodeSiteFileTransfer } from '../node-site-file-transfer';

/** Over the real disk and a real server, because what matters is what is on the disk afterwards. */
describe('downloadNew', () => {
  const transfer = new NodeSiteFileTransfer();
  let root: string;
  let destPath: string;
  let storage: http.Server;
  let answer: (response: http.ServerResponse) => void;
  let asked: number;

  beforeEach(async () => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'walde-download-'));
    destPath = path.join(root, 'invoice.pdf');
    asked = 0;
    answer = (response) => response.end('the invoice');
    storage = http.createServer((_request, response) => {
      asked += 1;
      answer(response);
    });
    await new Promise<void>((resolve) => storage.listen(0, '127.0.0.1', resolve));
  });

  afterEach(async () => {
    if (storage.listening) {
      await new Promise<void>((resolve) => storage.close(() => resolve()));
    }
    fs.rmSync(root, { recursive: true, force: true });
  });

  const url = (): string => `http://127.0.0.1:${(storage.address() as AddressInfo).port}/file-1`;

  it('saves the file', async () => {
    await transfer.downloadNew(url(), destPath);

    expect(fs.readFileSync(destPath, 'utf8')).toBe('the invoice');
  });

  it('leaves a file that is there as it was, and asks the storage for nothing', async () => {
    fs.writeFileSync(destPath, 'mine');

    const refused = transfer.downloadNew(url(), destPath);

    await expect(refused).rejects.toThrow(WaldeValidationError);
    await expect(refused).rejects.toThrow(`${destPath} already exists.`);
    expect(fs.readFileSync(destPath, 'utf8')).toBe('mine');
    expect(asked).toBe(0);
  });

  it('does not write through a link that leads nowhere yet', async () => {
    const elsewhere = path.join(root, 'elsewhere');
    fs.symlinkSync(elsewhere, destPath);

    await expect(transfer.downloadNew(url(), destPath)).rejects.toThrow(WaldeValidationError);

    expect(fs.existsSync(elsewhere)).toBe(false);
  });

  it('lets one of two downloads to the same path win', async () => {
    const outcomes = await Promise.allSettled([transfer.downloadNew(url(), destPath), transfer.downloadNew(url(), destPath)]);

    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(fs.readFileSync(destPath, 'utf8')).toBe('the invoice');
  });

  it('leaves nothing behind when the connection breaks in the middle', async () => {
    answer = (response) => {
      response.writeHead(200, { 'content-length': '1000' });
      response.write('the inv', () => response.destroy());
    };

    await expect(transfer.downloadNew(url(), destPath)).rejects.toThrow(WaldeNetworkError);

    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('leaves nothing behind when the storage refuses, or is not reached', async () => {
    answer = (response) => {
      response.statusCode = 403;
      response.end();
    };
    await expect(transfer.downloadNew(url(), destPath)).rejects.toThrow(`The file was not downloaded to "${destPath}": The download failed: the storage answered HTTP 403.`);

    const address = url();
    await new Promise<void>((resolve) => storage.close(() => resolve()));
    await expect(transfer.downloadNew(address, destPath)).rejects.toThrow(WaldeNetworkError);

    expect(fs.readdirSync(root)).toEqual([]);
  });

  it('says that it cannot write to a folder that is not there', async () => {
    const refused = transfer.downloadNew(url(), path.join(root, 'missing', 'invoice.pdf'));

    await expect(refused).rejects.toThrow(WaldeLocalError);
    await expect(refused).rejects.toThrow('cannot be written: ENOENT');
    expect(asked).toBe(0);
  });

  it('is not how download works, which writes over a file', async () => {
    fs.writeFileSync(destPath, 'an older and longer invoice');

    await transfer.download(url(), destPath);

    expect(fs.readFileSync(destPath, 'utf8')).toBe('the invoice');
  });
});
