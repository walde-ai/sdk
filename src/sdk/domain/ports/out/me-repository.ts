import type { Me, PersonName } from '@/sdk/domain/entities/me';
import type { OwnAccess } from '@/sdk/domain/entities/own-access';

/** Port for the record of the signed-in person, whom the credential names. */
export interface MeRepository {
  get(): Promise<Me>;
  setName(name: PersonName): Promise<Me>;
  getAccess(): Promise<OwnAccess>;
}
