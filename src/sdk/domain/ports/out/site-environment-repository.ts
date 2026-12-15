import type { SiteEnvironment } from '@/sdk/domain/entities/site-environment';
import type { EnvironmentEntryKind } from '@/sdk/domain/entities/environment';

export interface SetSiteEnvironmentValueInput {
  readonly siteId: string;
  readonly kind: EnvironmentEntryKind;
  readonly name: string;
  readonly value: string;
}

export interface DeleteSiteEnvironmentValueInput {
  readonly siteId: string;
  readonly kind: EnvironmentEntryKind;
  readonly name: string;
}

export interface SiteEnvironmentRepository {
  get(siteId: string): Promise<SiteEnvironment>;
  setValue(input: SetSiteEnvironmentValueInput): Promise<SiteEnvironment>;
  deleteValue(input: DeleteSiteEnvironmentValueInput): Promise<SiteEnvironment>;
  propagate(siteId: string): Promise<SiteEnvironment>;
  rotateKey(siteId: string): Promise<SiteEnvironment>;
}
