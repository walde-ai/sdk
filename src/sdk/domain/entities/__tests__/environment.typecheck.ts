import { z } from 'zod';
import { Option } from '@/std';
import { WaldeApi, WaldeEnv, WaldeTask } from '@/node';
import type { WaldeTrigger } from '@/sdk/domain/entities/task-trigger';

class ConfiguredHandler extends WaldeApi<{ orderId: string }, { ok: boolean }> {
  readonly inputSchema = z.object({ orderId: z.string() });
  readonly environment = {
    SHIPPING_BASE_URL: WaldeEnv.variable({ schema: z.string().url() }),
    SHIPPING_API_TOKEN: WaldeEnv.secret(),
    SHIPPING_REGION: WaldeEnv.variable().optional(),
    MAX_RETRIES: WaldeEnv.variable({ schema: z.coerce.number() }).optional(),
    OPTIONAL_TOKEN: WaldeEnv.secret().optional(),
    PLAIN_FLAG: WaldeEnv.variable(),
  };

  async handler(): Promise<{ ok: boolean }> {
    const url: string = this.env.SHIPPING_BASE_URL;
    const token: string = this.env.SHIPPING_API_TOKEN;
    const flag: string = this.env.PLAIN_FLAG;
    const region: Option<string> = this.env.SHIPPING_REGION;
    const retries: Option<number> = this.env.MAX_RETRIES;
    const optToken: Option<string> = this.env.OPTIONAL_TOKEN;

    // Destructuring from this.env()
    const {
      SHIPPING_BASE_URL,
      SHIPPING_API_TOKEN,
      SHIPPING_REGION,
      MAX_RETRIES,
    } = this.env();

    const destructuredUrl: string = SHIPPING_BASE_URL;
    const destructuredToken: string = SHIPPING_API_TOKEN;
    const destructuredRegion: Option<string> = SHIPPING_REGION;
    const destructuredRetries: Option<number> = MAX_RETRIES;

    // Undeclared name does not compile
    // @ts-expect-error UNDECLARED is not declared on environment
    const _undeclared = this.env.UNDECLARED;

    // Wrong type assignment does not compile
    // @ts-expect-error SHIPPING_BASE_URL is string, not number
    const _wrongType: number = this.env.SHIPPING_BASE_URL;

    // @ts-expect-error MAX_RETRIES is Option<number>, not number
    const _optionalAssignedDirectly: number = this.env.MAX_RETRIES;

    // @ts-expect-error destructured SHIPPING_BASE_URL is string, not number
    const _wrongDestructured: number = SHIPPING_BASE_URL;

    void [
      url,
      token,
      flag,
      region,
      retries,
      optToken,
      destructuredUrl,
      destructuredToken,
      destructuredRegion,
      destructuredRetries,
      _undeclared,
      _wrongType,
      _optionalAssignedDirectly,
      _wrongDestructured,
    ];
    return { ok: true };
  }
}

class EmptyEnvironmentHandler extends WaldeApi<undefined, { ok: boolean }> {
  readonly inputSchema = z.undefined();

  async handler(): Promise<{ ok: boolean }> {
    const emptyRecord = this.env();
    // @ts-expect-error handler declares no environment entries
    const _missing = this.env.ANYTHING;
    void [emptyRecord, _missing];
    return { ok: true };
  }
}

/**
 * The getter is the base class's: a plain `WaldeTask` reads the same
 * `this.env` with the same inference, without an API in its ancestry.
 */
class ConfiguredTask extends WaldeTask<{ orderId: string }, { ok: boolean }> {
  readonly inputSchema = z.object({ orderId: z.string() });
  readonly triggers: readonly WaldeTrigger<'http-api'>[] = [];
  readonly environment = {
    DIGEST_BASE_URL: WaldeEnv.variable({ schema: z.string().url() }),
    DIGEST_API_TOKEN: WaldeEnv.secret(),
  };

  async handler(): Promise<{ ok: boolean }> {
    const url: string = this.env.DIGEST_BASE_URL;
    const { DIGEST_API_TOKEN } = this.env();
    // @ts-expect-error DIGEST_BASE_URL is declared on no member named OTHER
    const _other = this.env.OTHER;
    // @ts-expect-error DIGEST_API_TOKEN is a string, not a number
    const _wrongType: number = DIGEST_API_TOKEN;
    void [url, _other, _wrongType];
    return { ok: true };
  }
}

/**
 * The inference survives a second level: a class that extends an API which
 * already declares its environment reads the declared names with their types.
 */
class CheckoutApi extends WaldeApi<undefined, { ok: boolean }> {
  readonly inputSchema = z.undefined();
  readonly environment = {
    CHECKOUT_BASE_URL: WaldeEnv.variable({ schema: z.string().url() }),
    STRIPE_SECRET_KEY: WaldeEnv.secret(),
  };

  async handler(): Promise<{ ok: boolean }> {
    return { ok: true };
  }
}

class ExpressCheckoutApi extends CheckoutApi {
  async handler(): Promise<{ ok: boolean }> {
    const url: string = this.env.CHECKOUT_BASE_URL;
    const token: string = this.env.STRIPE_SECRET_KEY;
    const { CHECKOUT_BASE_URL } = this.env();
    // @ts-expect-error UNDECLARED is not declared on environment
    const _undeclared = this.env.UNDECLARED;
    void [token, CHECKOUT_BASE_URL, _undeclared];
    return { ok: url.length > 0 };
  }
}

void [ConfiguredHandler, EmptyEnvironmentHandler, ConfiguredTask, CheckoutApi, ExpressCheckoutApi];
