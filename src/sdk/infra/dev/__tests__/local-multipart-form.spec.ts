import { describe, expect, it } from 'vitest';

import { multipartBoundaryOf, readMultipartForm } from '../local-multipart-form';

async function encoded(form: FormData): Promise<{ body: Buffer; contentType: string }> {
  const request = new Request('http://localhost/', { method: 'POST', body: form });
  return { body: Buffer.from(await request.arrayBuffer()), contentType: request.headers.get('content-type') ?? '' };
}

describe('readMultipartForm', () => {
  it('reads the fields before the file and the file part with its content type, as a browser encodes them', async () => {
    const form = new FormData();
    form.append('waldeExpires', '123');
    form.append('waldeContentType', 'image/png');
    form.append('file', new Blob([new Uint8Array([0, 13, 10, 45, 45, 255])], { type: 'image/png' }), 'a.png');
    form.append('after', 'ignored');
    const { body, contentType } = await encoded(form);
    const boundary = multipartBoundaryOf(contentType);
    expect(boundary).not.toBeNull();
    const read = readMultipartForm(body, boundary ?? '');
    expect(read?.fields).toEqual(new Map([['waldeExpires', '123'], ['waldeContentType', 'image/png']]));
    expect(read?.file?.contentType).toBe('image/png');
    expect([...(read?.file?.bytes ?? [])]).toEqual([0, 13, 10, 45, 45, 255]);
  });

  it('answers null for a body that is not a form with that boundary, and no boundary for another content type', () => {
    expect(readMultipartForm(Buffer.from('hello'), 'x')).toBeNull();
    expect(readMultipartForm(Buffer.from('--x\r\nContent-Disposition: form-data; name="a"\r\n\r\nunterminated'), 'x')).toBeNull();
    expect(multipartBoundaryOf('application/json')).toBeNull();
    expect(multipartBoundaryOf(undefined)).toBeNull();
    expect(multipartBoundaryOf('multipart/form-data; boundary="quoted"')).toBe('quoted');
  });
});
