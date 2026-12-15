import { Site } from '@/sdk/domain/entities';
import { type Locale } from '@/sdk/domain/entities/locale-catalogue';
import type { SiteUserPool } from '@/sdk/domain/entities/site-user-pool';

/**
 * Reason the associate-certificates operation reported a given outcome.
 * Closed union of the four values the API emits.
 */
export type CertificateAssociationReason =
  | 'associated-now'
  | 'certificate-not-ready'
  | 'certificate-not-found'
  | 'distribution-not-found';

/**
 * Certificate association result
 */
export interface CertificateAssociation {
  associated: boolean;
  reason: CertificateAssociationReason;
}

/**
 * Certificate associations response
 */
export interface CertificateAssociationsResult {
  site: Site;
  certificateAssociations: Record<string, CertificateAssociation>;
}

/**
 * Repository interface for site data access
 */
export interface SiteRepository {
  /**
   * Retrieves all sites for the authenticated user
   */
  getAll(): Promise<Site[]>;

  /**
   * Retrieves a single site by ID
   */
  get(siteId: string): Promise<Site>;

  /**
   * Creates or updates a site
   * If site.id is empty, creates new site (POST /v1/sites)
   * If site.id is provided, updates existing site (POST /v1/sites/<id>)
   */
  save(site: Site): Promise<Site>;

  /**
   * Adds a custom domain to a site
   */
  addCustomDomain(siteId: string, domain: string): Promise<Site>;

  /**
   * Associates validated ACM certificates with CloudFront distributions
   * for custom domains in VERIFICATION_PENDING status.
   */
  associateCertificates(siteId: string): Promise<CertificateAssociationsResult>;

  /**
   * Declares the site's primary language without running provisioning.
   * The site must be in the UPDATED state; the field can only be changed,
   * never cleared.
   */
  setDefaultLocale(siteId: string, locale: Locale): Promise<Site>;

  /**
   * Lists the deployed user pools recorded for a site (`GET /v1/sites/{id}/user-pools`).
   */
  listUserPools(siteId: string): Promise<SiteUserPool[]>;
}
