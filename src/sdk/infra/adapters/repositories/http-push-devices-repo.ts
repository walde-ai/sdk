import type { PushDevice, PushDeviceInput } from '@/sdk/domain/entities/push-device';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { PushDevicesRepository } from '@/sdk/domain/ports/out/push-devices-repository';

/** {@link PushDevicesRepository} over the routes under `/v1/push-devices`. */
export class HttpPushDevicesRepository implements PushDevicesRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async get(deviceId: string): Promise<PushDevice> {
    return this.backend.get<PushDevice>(pathOf(deviceId));
  }

  async put({ deviceId, ...body }: PushDeviceInput): Promise<void> {
    await this.backend.put<unknown>(pathOf(deviceId), body);
  }

  async delete(deviceId: string): Promise<void> {
    await this.backend.delete<unknown>(pathOf(deviceId));
  }
}

function pathOf(deviceId: string): string {
  return `/v1/push-devices/${encodeURIComponent(deviceId)}`;
}
