import type { Option } from '@/std';

export type SiteEnvironmentPropagationState = 'PENDING' | 'APPLIED' | 'FAILED';

export interface SiteEnvironmentVariable {
  readonly name: string;
  readonly kind: 'variable';
  readonly required: boolean;
  readonly usedBy: readonly string[];
  readonly configured: boolean;
  readonly value: Option<string>;
  readonly updatedAt: string;
}

export interface SiteEnvironmentSecret {
  readonly name: string;
  readonly kind: 'secret';
  readonly required: boolean;
  readonly usedBy: readonly string[];
  readonly configured: boolean;
  readonly updatedAt: string;
}

export type SiteEnvironmentEntry = SiteEnvironmentVariable | SiteEnvironmentSecret;

export interface SiteEnvironmentPropagation {
  readonly state: SiteEnvironmentPropagationState;
  readonly revision: number;
  readonly appliedRevision: number;
  readonly error: string;
}

export interface SiteEnvironmentSize {
  readonly bytes: number;
  readonly limit: number;
}

export interface SiteEnvironment {
  readonly siteId: string;
  readonly entries: readonly SiteEnvironmentEntry[];
  readonly propagation: SiteEnvironmentPropagation;
  readonly size: SiteEnvironmentSize;
}
