import type { IStaffNotificationGateway, IStaffNotificationGatewayFactory, SentStaffNotification, StaffNotification } from '@/sdk/domain/ports/out/staff-notification-gateway';
import { printableText } from '@/sdk/infra/dev/workflows/printable-text';

const LABEL = '[walde staff]';

export interface LocalStaffNotificationsDependencies {
  readonly newId: () => string;
  readonly print: (line: string) => void;
}

/**
 * Walde's staff under `walde dev`: a notification is two lines of the
 * terminal, and nobody gets it. The limits of a day and whether the case
 * exists are checked by Walde alone.
 */
export class LocalStaffNotifications implements IStaffNotificationGatewayFactory, IStaffNotificationGateway {
  constructor(private readonly dependencies: LocalStaffNotificationsDependencies) {}

  create(): IStaffNotificationGateway {
    return this;
  }

  async notify({ title, body, caseId }: StaffNotification): Promise<SentStaffNotification> {
    const { newId, print } = this.dependencies;
    print(`${LABEL} ${JSON.stringify(printableText(title))}${caseId === null ? '' : ` case ${printableText(caseId)}`}`);
    print(`${' '.repeat(LABEL.length)} ${printableText(body)}`);
    return { notificationId: `local-${newId()}` };
  }
}
