import { WaldeWhatsAppNumbers } from '@/sdk/domain/entities/grant/whatsapp-grant';
import type { WaldeGrantSet } from '@/sdk/domain/entities/grant/walde-grant-set';
import { checkWhatsAppContent, type WhatsAppContent } from '@/sdk/domain/entities/whatsapp-content';
import type { RepeatableSendCount } from '@/sdk/domain/entities/repeatable-send-count';
import { WaldeWhatsAppAccessError, WaldeWhatsAppError } from '@/sdk/domain/errors';
import type { IWhatsAppGateway, IWhatsAppGatewayFactory, SentWhatsAppMessage, WhatsAppInvocation } from '@/sdk/domain/ports/out/whatsapp-gateway';

/** The invocation in progress, with what makes its sends the same when it runs again. */
export interface RunningWhatsAppInvocation extends WhatsAppInvocation {
  /** The same when the platform runs the same work again: a message delivered twice, or a new attempt of a step. */
  readonly eventId: string;
  readonly sends: RepeatableSendCount;
}

export interface RunCloudWhatsAppOperationDependencies {
  readonly grants: WaldeGrantSet;
  readonly gateways: () => IWhatsAppGatewayFactory;
  /** It throws outside an invocation. */
  readonly invocation: () => RunningWhatsAppInvocation;
  /** A short text that stands for a longer one. */
  readonly digestOf: (text: string) => string;
}

export interface CloudWhatsAppSend {
  /** The method of the chain, as its developer wrote it. */
  readonly operation: string;
  readonly number: string;
  readonly to: string;
  readonly content: WhatsAppContent;
}

/** Runs one operation on WhatsApp for a handler. The grant is checked here too, because the push does not check the types of a project. */
export class RunCloudWhatsAppOperation {
  constructor(private readonly dependencies: RunCloudWhatsAppOperationDependencies) {}

  async send({ operation, number, to, content }: CloudWhatsAppSend): Promise<SentWhatsAppMessage> {
    return await this.execute(operation, async (gateway, { task, eventId, sends }) => {
      if (typeof to !== 'string' || to.trim() === '') {
        throw new WaldeWhatsAppError('invalid-message', 'whatsapp().to() needs the id of a customer, or a phone number that starts with +.');
      }
      checkWhatsAppContent(content);
      const alike = this.dependencies.digestOf(JSON.stringify([task, eventId, number, to, content]));
      const place = sends.take(alike);
      try {
        return await gateway.send({ number, to, content, sendKey: `${alike}.${place}` });
      } catch (error) {
        sends.giveBack(alike, place);
        throw error;
      }
    });
  }

  async execute<Answer>(operation: string, work: (gateway: IWhatsAppGateway, invocation: RunningWhatsAppInvocation) => Promise<Answer>): Promise<Answer> {
    const { grants, gateways, invocation } = this.dependencies;
    if (!grants.covers(WaldeWhatsAppNumbers, 'send')) {
      const { handlerName: handler } = grants;
      throw new WaldeWhatsAppAccessError(
        `The handler ${handler} does not grant send on WhatsApp, which ${operation} needs. Add WaldeWhatsApp.grant().send() to its readonly permissions.`,
        { handler, operation },
      );
    }
    const running = invocation();
    return await work(gateways().create({ task: running.task, signal: running.signal }), running);
  }
}
