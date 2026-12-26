import { WaldeGrant } from './walde-grant';
import type { WaldeGrantKind } from './grant-kinds';

/** The grant kind string for the cases of a site. */
export const CASE_GRANT_KIND_NAME = 'case' as const;

/** The name of the one resource of the kind: a site has one set of cases. */
export const CASE_GRANT_RESOURCE_NAME = 'cases' as const;

/**
 * The capabilities a case grant offers: `read` (the cases, their events and
 * their files), `write` (comments, details and files), `manage` (who has a
 * case, its status and its outcome), `runs` (its workflow runs) and `delete`
 * (a resolved case, for good). None of them includes another, and each covers
 * every case of the site.
 */
export type WaldeCaseCapability = 'read' | 'write' | 'manage' | 'runs' | 'delete';

/** The canonical order of case capabilities. */
export const CASE_CAPABILITIES: readonly WaldeCaseCapability[] = Object.freeze(['read', 'write', 'manage', 'runs', 'delete']);

function canonicalCaseCapabilities<TCapability extends WaldeCaseCapability>(capabilities: readonly TCapability[]): TCapability[] {
  return CASE_CAPABILITIES.filter((capability): capability is TCapability => capabilities.includes(capability as TCapability));
}

/** A frozen grant over the cases of the site, built through `WaldeCases.grant()`. */
export class WaldeCaseGrant<TCapability extends WaldeCaseCapability> extends WaldeGrant<typeof CASE_GRANT_KIND_NAME, typeof WaldeCases, TCapability> {
  constructor(capabilities: readonly TCapability[]) {
    super(CASE_GRANT_KIND_NAME, WaldeCases, canonicalCaseCapabilities(capabilities));
    Object.freeze(this);
  }

  /** Lists cases, and reads one with its events and its files. */
  read(): WaldeCaseGrant<TCapability | 'read'> {
    return new WaldeCaseGrant<TCapability | 'read'>([...this.capabilities, 'read']);
  }

  /** Comments, changes the title, the category and the tags, and attaches files. */
  write(): WaldeCaseGrant<TCapability | 'write'> {
    return new WaldeCaseGrant<TCapability | 'write'>([...this.capabilities, 'write']);
  }

  /** Assigns a case, sets its status, resolves it and reopens it. */
  manage(): WaldeCaseGrant<TCapability | 'manage'> {
    return new WaldeCaseGrant<TCapability | 'manage'>([...this.capabilities, 'manage']);
  }

  /** Starts workflow runs, on a new case or on one that exists, and pauses, resumes and cancels them. */
  runs(): WaldeCaseGrant<TCapability | 'runs'> {
    return new WaldeCaseGrant<TCapability | 'runs'>([...this.capabilities, 'runs']);
  }

  /** Deletes a resolved case for good. */
  delete(): WaldeCaseGrant<TCapability | 'delete'> {
    return new WaldeCaseGrant<TCapability | 'delete'>([...this.capabilities, 'delete']);
  }
}

/**
 * The cases of the site, as a resource that a task declares access to in its
 * `permissions`. A grant covers every case of the site: the platform cannot
 * know which customer a handler serves, so the handler compares the requester
 * of a case with its user.
 */
export abstract class WaldeCases {
  static grant(): WaldeCaseGrant<never> {
    return new WaldeCaseGrant<never>([]);
  }
}

/** Registry entry for the `case` grant kind. */
export const CASE_GRANT_KIND: WaldeGrantKind = Object.freeze({
  kind: CASE_GRANT_KIND_NAME,
  capabilities: CASE_CAPABILITIES,
  isResource: (value: unknown): boolean => value === WaldeCases,
  resourceName: (): string => CASE_GRANT_RESOURCE_NAME,
  noun: 'cases',
});
