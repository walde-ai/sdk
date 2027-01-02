import { whatsAppNotAvailable } from '@/sdk/domain/entities/whatsapp-not-available';
import type { IWhatsAppGateway, IWhatsAppGatewayFactory, WhatsAppInvocation } from '@/sdk/domain/ports/out/whatsapp-gateway';

import type { DeployedTaskAccess } from './deployed-task-access';
import { HttpWhatsAppGateway } from './http-whatsapp-gateway';

/** The WhatsApp numbers of the stage for a deployed task. */
export class DeployedWhatsAppGatewayFactory implements IWhatsAppGatewayFactory {
  constructor(private readonly access: Pick<DeployedTaskAccess, 'forCalls'>) {}

  create(invocation: WhatsAppInvocation): IWhatsAppGateway {
    return new HttpWhatsAppGateway(this.access.forCalls({ what: 'WhatsApp', notHere: whatsAppNotAvailable }), invocation);
  }
}
