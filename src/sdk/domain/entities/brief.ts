export type BriefState =
  | 'DRAFT'
  | 'INTENT_DEFINED'
  | 'TECH_SPEC_DEFINED'
  | 'IMPLEMENTING'
  | 'IMPLEMENTED'
  | 'FAILED'
  | 'ARCHIVED';

export type SectionKey =
  | 'intent'
  | 'namingConventions'
  | 'contracts'
  | 'architecture'
  | 'approach'
  | 'appendix'
  | 'designDecisions';

export type MockupState = 'active' | 'discarded';

export interface BriefComment {
  author: { name: string };
  content: string;
  timestamp: string;
}

export interface BriefEnvelope {
  id: string;
  projectId: string;
  tenantId: string;
  title: string;
  state: BriefState;
  createdAt: string;
  tags: Record<string, string>;
}

export interface EditPayload {
  title?: string;
  state?: BriefState;
  sections?: Partial<Record<SectionKey, string>>;
}

export interface CommentAddPayload {
  content: string;
}

/**
 * A materialised mockup entry on the client-facing Brief.
 */
export interface Mockup {
  name: string;
  friendlyName: string;
  latestVersion: string;
  versionCount: number;
  state: MockupState;
}

/**
 * A materialised brief-asset entry on the client-facing Brief. A brief asset
 * is binary UI material (a logo, a photograph, an icon set) attached to a
 * brief and frozen with it; the implementing Coder bundles it into the build.
 */
export interface BriefAsset {
  name: string;
  latestVersion: string;
  versionCount: number;
  contentType: string;
  sizeBytes: number;
}

/**
 * Discriminator for the Brief event types the SDK can submit through
 * `appendEvent`. Mockup mutations flow through `appendEvent` with these values;
 * brief asset mutations (`assetAdd`, `assetRemove`) and tag mutations
 * (`tagAdd`, `tagRemove`) do likewise.
 */
export type BriefEventType =
  | 'edit'
  | 'commentAdd'
  | 'mockupAdd'
  | 'mockupDiscard'
  | 'mockupRestore'
  | 'assetAdd'
  | 'assetRemove'
  | 'tagAdd'
  | 'tagRemove';

export class BriefEvent {
  constructor(
    public readonly id: string,
    public readonly briefId: string,
    public readonly type: BriefEventType,
    public readonly author: { name: string },
    public readonly timestamp: string,
    public readonly payload: Record<string, any>
  ) {}
}

export class Brief {
  constructor(
    public readonly id: string,
    public readonly projectId: string,
    public readonly tenantId: string,
    public readonly title: string,
    public readonly state: BriefState,
    public readonly createdAt: string,
    public readonly sections: Record<string, string>,
    public readonly comments: BriefComment[],
    public readonly mockups: Mockup[],
    public readonly assets: BriefAsset[],
    public readonly tags: Record<string, string>
  ) {}
}
