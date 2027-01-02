import type { PushDevice, PushDeviceInput } from '@/sdk/domain/entities/push-device';

/** The devices of the caller that show notifications. */
export interface PushDevicesRepository {
  get(deviceId: string): Promise<PushDevice>;
  put(input: PushDeviceInput): Promise<void>;
  delete(deviceId: string): Promise<void>;
}
