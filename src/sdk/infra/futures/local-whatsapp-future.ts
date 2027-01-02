import { Future, type Result, err, ok } from '@/std';

import type { LocalEventDispatchDocument } from '@/sdk/domain/entities/trigger-run';
import { toWaldeError, type WaldeError } from '@/sdk/domain/errors';
import type { ILocalWhatsAppClient, LocalWhatsAppMessage, LocalWhatsAppMessageRequest } from '@/sdk/domain/ports/out/local-whatsapp-client';

/** What `localWhatsApp()` needs: the port `walde dev` serves on, 3001 unless the developer started it elsewhere. */
export interface LocalWhatsAppParams {
  readonly port?: number;
}

/**
 * WhatsApp of the running `walde dev`, `localWhatsApp({ port })`:
 * `receive({ from, to, text, buttonId, file }).resolve()` delivers a message
 * to every task that receives them, and answers one delivery per task. It is
 * how `walde whatsapp receive` works.
 */
export class LocalWhatsAppFuture extends Future<LocalWhatsAppFuture, never> {
  constructor(private readonly params: { readonly port: number }, private readonly client: ILocalWhatsAppClient) {
    super({ parent: undefined as never });
  }

  receive(message: LocalWhatsAppMessage): LocalWhatsAppReceiveFuture {
    return new LocalWhatsAppReceiveFuture({ ...message, port: this.params.port }, this.client);
  }

  async resolve(): Promise<Result<LocalWhatsAppFuture, never>> {
    return ok(this);
  }
}

/** The terminal future of `localWhatsApp().receive(...)`. */
export class LocalWhatsAppReceiveFuture extends Future<LocalEventDispatchDocument, WaldeError> {
  constructor(private readonly request: LocalWhatsAppMessageRequest, private readonly client: ILocalWhatsAppClient) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<LocalEventDispatchDocument, WaldeError>> {
    try {
      return ok(await this.client.receive(this.request));
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}
