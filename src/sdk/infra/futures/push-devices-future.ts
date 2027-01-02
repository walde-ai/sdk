import { Future, Result, err, ok } from '@/std';

import type { PushDevice, PushDeviceInput } from '@/sdk/domain/entities/push-device';
import { WaldeError, WaldeUsageError } from '@/sdk/domain/errors';
import { toWaldeError } from '@/sdk/domain/errors/to-walde-error';
import type { PushDevicesRepository } from '@/sdk/domain/ports/out/push-devices-repository';

/** One call about a device, sent when it is resolved. */
export class PushDeviceOperationFuture<Value> extends Future<Value, never> {
  constructor(private readonly run: () => Promise<Value>) {
    super({ parent: undefined as never });
  }

  async resolve(): Promise<Result<Value, WaldeError>> {
    try {
      return ok(await this.run());
    } catch (error) {
      return err(toWaldeError(error));
    }
  }
}

/**
 * `admin.pushDevices()`: the browsers in which the caller gets notifications.
 * The id of one is a ULID that the application makes once and keeps in it.
 */
export class PushDevicesFuture extends Future<never, never> {
  constructor(private readonly params: { readonly pushDevicesRepo: PushDevicesRepository }) {
    super({ parent: undefined as never });
  }

  /** Whether the device gets notifications, about what, and the key to subscribe with. */
  get({ deviceId }: { readonly deviceId: string }): PushDeviceOperationFuture<PushDevice> {
    return new PushDeviceOperationFuture(() => this.params.pushDevicesRepo.get(deviceId));
  }

  /** Registers the device or changes its events. The row ends after 60 days, so repeat the call at each start of the application. */
  put(input: PushDeviceInput): PushDeviceOperationFuture<void> {
    return new PushDeviceOperationFuture(() => this.params.pushDevicesRepo.put(input));
  }

  /** Succeeds also for a device that is not registered. */
  delete({ deviceId }: { readonly deviceId: string }): PushDeviceOperationFuture<void> {
    return new PushDeviceOperationFuture(() => this.params.pushDevicesRepo.delete(deviceId));
  }

  async resolve(): Promise<Result<never, string>> {
    throw new WaldeUsageError('PushDevicesFuture is a navigation future and cannot be resolved directly. Call .get({ deviceId }), .put(input) or .delete({ deviceId }).');
  }
}
