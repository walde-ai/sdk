import type { OpenItem } from '@/sdk/domain/entities/open-item';

/** Port for the open items route (spec issues/2026-12-22-hub-ux, spec-05), resolved server-side from the caller's credential. */
export interface OpenItemsRepository {
  list(): Promise<OpenItem[]>;
}
