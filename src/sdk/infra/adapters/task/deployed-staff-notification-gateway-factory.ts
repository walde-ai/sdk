import { waldeStaffNotAvailable } from '@/sdk/domain/entities/walde-staff-not-available';
import type { IStaffNotificationGateway, IStaffNotificationGatewayFactory, StaffNotificationInvocation } from '@/sdk/domain/ports/out/staff-notification-gateway';

import type { DeployedTaskAccess } from './deployed-task-access';
import { HttpStaffNotificationGateway } from './http-staff-notification-gateway';

/** The way to Walde's staff for a deployed task. */
export class DeployedStaffNotificationGatewayFactory implements IStaffNotificationGatewayFactory {
  constructor(private readonly access: Pick<DeployedTaskAccess, 'forCalls'>) {}

  create(invocation: StaffNotificationInvocation): IStaffNotificationGateway {
    return new HttpStaffNotificationGateway(this.access.forCalls({ what: "Walde's staff", notHere: waldeStaffNotAvailable }), invocation);
  }
}
