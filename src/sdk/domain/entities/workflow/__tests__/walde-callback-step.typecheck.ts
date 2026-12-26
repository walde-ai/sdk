import { z } from 'zod';

import { invokeTask, simulateWorkflowStep, WaldeStep, WaldeTrigger } from '@/node';
import type { WaldeCompletionToken } from '@/sdk/domain/entities/workflow/completion-token';
import { WaldeCallbackStep } from '@/sdk/domain/entities/workflow/walde-callback-step';

/**
 * What a callback step compiles with, and what it must not. This file is
 * type-checked (`npm run test:types`) and never executed.
 */

interface QuoteRequest {
  readonly sku: string;
}
interface Quote {
  readonly quoteStatus: 'offered' | 'declined';
}

class RequestQuote extends WaldeCallbackStep<QuoteRequest, Quote> {
  readonly inputSchema = z.object({ sku: z.string() });
  readonly outputSchema = z.object({ quoteStatus: z.enum(['offered', 'declined']) });

  async send({ sku }: QuoteRequest, token: WaldeCompletionToken): Promise<void> {
    // The source is always a step, so its members need no check of the kind.
    const key = `${this.context.event.id}.${this.context.event.source.attempt}`;
    await fetch('https://provider.example/quotes', { method: 'POST', body: JSON.stringify({ sku, key, callbackUrl: token.callbackUrl }), signal: this.context.signal });
    // @ts-expect-error the token cannot be changed
    token.value = 'mine';
  }
}

/** The step has the input of `send` and the answer of the other system as its output. */
const step: WaldeStep<QuoteRequest, Quote> = WaldeStep.of(RequestQuote).timeout('5d');
// @ts-expect-error the answer has other fields
const wrongOutput: WaldeStep<QuoteRequest, { price: number }> = WaldeStep.of(RequestQuote);
const inTest = invokeTask(new RequestQuote(), simulateWorkflowStep({ input: { sku: 'A-1' }, step: 'requestQuote' }));

class WithMethod extends RequestQuote {
  // @ts-expect-error the handler is sealed
  async handler(): Promise<Quote> {
    return { quoteStatus: 'offered' };
  }
}

class WithProperty extends RequestQuote {
  // @ts-expect-error the handler is sealed
  readonly handler = async (): Promise<Quote> => ({ quoteStatus: 'offered' });
}

class WithTrigger extends RequestQuote {
  // @ts-expect-error only a workflow runs a callback step
  readonly triggers = [WaldeTrigger.httpApi()];
}

// @ts-expect-error the platform cannot check an answer without its schema
class WithoutOutputSchema extends WaldeCallbackStep<QuoteRequest, Quote> {
  readonly inputSchema = z.object({ sku: z.string() });

  async send(): Promise<void> {}
}

void [step, wrongOutput, inTest, WithMethod, WithProperty, WithTrigger, WithoutOutputSchema];
