import type { OpenItem } from '@/sdk/domain/entities/open-item';
import type { BackendCommunication } from '@/sdk/domain/ports/out/backend-communication';
import type { OpenItemsRepository } from '@/sdk/domain/ports/out/open-items-repository';

/** {@link OpenItemsRepository} over `GET /v1/open-items`. */
export class HttpOpenItemsRepository implements OpenItemsRepository {
  constructor(private readonly backend: BackendCommunication) {}

  async list(): Promise<OpenItem[]> {
    return (await this.backend.get<{ items: OpenItem[] }>('/v1/open-items')).items;
  }
}
