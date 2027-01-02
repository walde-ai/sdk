/**
 * Compile-time pins of `WaldeTool`: the handler is typed by the two
 * parameters of the class, and `this.cloud()` reaches only what the tool's own
 * `permissions` grant.
 *
 * Type-checked by `npm run test:types` (`tsc -p tsconfig.typecheck.json`).
 */
import { z } from 'zod';

import type { Option } from '@/std';

import { WaldeAgent } from '../agent';
import type { CaseUser } from '../case/walde-case';
import { WaldeFileView } from '../file-view';
import { WaldeModel } from '../model-capability';
import { WaldeStore } from '../store';
import { WaldeTool } from '../tool';
import type { WaldeRunPerson } from '../tool-context';
import type { WaldeToolFile } from '../tool-files';

class OrdersStore extends WaldeStore {
  static readonly kindOfOrders = 'orders';
}
class InvoicesStore extends WaldeStore {
  static readonly kindOfInvoices = 'invoices';
}

const InputSchema = z.object({ orderId: z.string(), limit: z.number().default(10) });
const OutputSchema = z.object({ status: z.enum(['paid', 'shipped']) });
type Input = z.infer<typeof InputSchema>;
type Output = z.infer<typeof OutputSchema>;

export class GetOrder extends WaldeTool<Input, Output> {
  readonly description = 'Returns one order.';
  readonly inputSchema = InputSchema;
  readonly outputSchema = OutputSchema;
  readonly permissions = [OrdersStore.grant().read()];

  async handler(input: Input): Promise<Output> {
    const limit: number = input.limit;
    const person: Option<WaldeRunPerson> = this.context.run.person;
    const customer: CaseUser | undefined = person.isSome() ? person.value.user : undefined;
    const signal: AbortSignal = this.context.signal;
    const sheet: Promise<WaldeToolFile> = this.context.files.open('file-1');
    const report: Promise<{ readonly id: string }> = this.context.files.add({ name: 'report.txt', contentType: 'text/plain', body: 'Paid' });
    this.context.logger.info('order read', { orderId: input.orderId });
    void [limit, person, customer, signal, sheet, report];

    const orders = this.cloud().store(OrdersStore);
    void orders.get({ orderId: input.orderId }).resolve();
    // @ts-expect-error -- put needs OrdersStore.grant().write().
    void orders.put({ orderId: input.orderId });
    // @ts-expect-error -- InvoicesStore is not granted.
    void this.cloud().store(InvoicesStore);
    return { status: 'paid' };
  }
}

/** The needs are inferred as the constants, and `optional()` is allowed where the class is. */
export class ReadSheet extends GetOrder {
  readonly needs = [WaldeModel.IMAGES, WaldeModel.PDFS];
}

export class CreditBook extends WaldeAgent {
  readonly instructions = 'You keep the credit book.';
  readonly tools = [GetOrder, ReadSheet.optional(), WaldeFileView.images()];
}

export class WrongNeed extends GetOrder {
  // @ts-expect-error -- a need is a constant of WaldeModel.
  readonly needs = ['sound'];
}

// @ts-expect-error -- the base class is no tool.
WaldeTool.optional();

export class WrongResult extends WaldeTool<Input, Output> {
  readonly description = 'Returns what its schema does not allow.';
  readonly inputSchema = InputSchema;
  readonly outputSchema = OutputSchema;

  // @ts-expect-error -- the handler returns the output of the class.
  async handler(): Promise<{ status: number }> {
    return { status: 1 };
  }
}

// @ts-expect-error -- a tool needs a description.
export class NoDescription extends WaldeTool<Input, Output> {
  readonly inputSchema = InputSchema;
  readonly outputSchema = OutputSchema;

  async handler(): Promise<Output> {
    return { status: 'paid' };
  }
}
