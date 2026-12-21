import { randomBytes } from 'crypto';
import * as fs from 'fs';
import * as http from 'http';
import * as https from 'https';
import * as path from 'path';
import { pipeline } from 'stream/promises';

import type { WaldeUploadTarget } from '@/sdk/domain/entities/file';
import type { ISiteFileTransfer } from '@/sdk/domain/ports/out/site-file-transfer';
import { UPLOAD_FILE_FIELD, readUploadRefusal, uploadFailureOf } from './fetch-files-upload-transport';

type RequestFunction = (url: URL, options: http.RequestOptions, callback: (response: http.IncomingMessage) => void) => http.ClientRequest;

function requestFor(url: URL): RequestFunction {
  return (url.protocol === 'https:' ? https.request : http.request) as RequestFunction;
}

async function readBody(response: http.IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  for await (const chunk of response) {
    chunks.push(chunk as Buffer);
  }
  return Buffer.concat(chunks).toString('utf8');
}

function quoteFileName(fileName: string): string {
  return fileName.replace(/["\r\n\\]/g, '_');
}

/**
 * The node admin client's transfer. `upload` builds the multipart body
 * itself so that its `Content-Length` is known before a byte is sent: the
 * target's fields in their order, then the file streamed from disk as the
 * last part, `file`. It never sends a chunked request, which the storage
 * refuses. `download` streams the answer of a download target to the path.
 */
export class NodeSiteFileTransfer implements ISiteFileTransfer {
  async sizeOf(filePath: string): Promise<number> {
    const stats = await fs.promises.stat(filePath);
    if (!stats.isFile()) {
      throw new Error(`'${filePath}' is not a file.`);
    }
    return stats.size;
  }

  async upload(target: WaldeUploadTarget, filePath: string, contentType: string): Promise<void> {
    const size = await this.sizeOf(filePath);
    const boundary = `----walde${randomBytes(12).toString('hex')}`;
    const fieldParts = Object.entries(target.fields).map(([name, value]) => (
      `--${boundary}\r\nContent-Disposition: form-data; name="${name}"\r\n\r\n${value}\r\n`
    ));
    const head = Buffer.from([
      ...fieldParts,
      `--${boundary}\r\nContent-Disposition: form-data; name="${UPLOAD_FILE_FIELD}"; filename="${quoteFileName(path.basename(filePath))}"\r\nContent-Type: ${contentType}\r\n\r\n`,
    ].join(''), 'utf8');
    const tail = Buffer.from(`\r\n--${boundary}--\r\n`, 'utf8');
    const url = new URL(target.url);

    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = requestFor(url)(url, {
        method: 'POST',
        headers: {
          'Content-Type': `multipart/form-data; boundary=${boundary}`,
          'Content-Length': String(head.byteLength + size + tail.byteLength),
        },
      }, resolve);
      request.on('error', reject);
      request.write(head);
      const file = fs.createReadStream(filePath);
      file.on('error', (error) => request.destroy(error));
      file.on('end', () => request.end(tail));
      file.pipe(request, { end: false });
    });
    const status = response.statusCode ?? 0;
    const body = await readBody(response);
    if (status >= 200 && status < 300) {
      return;
    }
    const failure = uploadFailureOf(target, readUploadRefusal(status, body));
    throw new Error(failure !== null ? failure.message : `The upload of "${target.path}" failed: the storage answered HTTP ${status}.`);
  }

  async download(url: string, destPath: string): Promise<void> {
    const address = new URL(url);
    const response = await new Promise<http.IncomingMessage>((resolve, reject) => {
      const request = requestFor(address)(address, { method: 'GET' }, resolve);
      request.on('error', reject);
      request.end();
    });
    const status = response.statusCode ?? 0;
    if (status < 200 || status >= 300) {
      response.resume();
      throw new Error(`The download failed: the storage answered HTTP ${status}.`);
    }
    await pipeline(response, fs.createWriteStream(destPath));
  }
}
