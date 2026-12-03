/**
 * The brief lifecycle state. `INTENT_READY` (the intent-ready-state spec) is
 * the readiness gate between `DRAFT` and `INTENT_DEFINED`: the Product
 * Manager moves a brief to it when the draft is presentable, the hub's
 * Finalize action and the PM's finalize tool operate only from it, and any
 * content-mutation event while the server-side fold holds it returns the
 * brief to `DRAFT`. The union widening is additive and type-only: every
 * legacy state value remains valid, and `create` still births briefs
 * directly in `INTENT_DEFINED` (a human authoring a complete brief through
 * the SDK, not a finalization).
 */
export type BriefState =
  | 'DRAFT'
  | 'INTENT_READY'
  | 'INTENT_DEFINED'
  | 'TECH_SPEC_DEFINED'
  | 'IMPLEMENTING'
  | 'INTERRUPTED'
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

/**
 * The author identity stamped on a brief event: the display name, the
 * hidden user id (the empty string for agent-authored events), and the
 * avatar discriminator — `user` renders the neutral avatar, `agent` the
 * brand-colored one.
 */
export interface BriefEventAuthor {
  name: string;
  userId: string;
  authorType: 'user' | 'agent';
}

export interface BriefComment {
  author: BriefEventAuthor;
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
 * The closed provenance vocabulary of a brief asset: which byte source
 * resolved the `assetAdd` that filed it. `chatAttachment` is a file attached
 * to a chat message; `kbObject` is a previously-ingested Knowledge Base
 * object; `agentUpload` is the presigned direct-to-S3 upload source (a local
 * file the agent uploaded through `uploadAsset`); `unrecorded` is the honest
 * backfill for events persisted before the field existed.
 */
export type AssetSource = 'chatAttachment' | 'kbObject' | 'agentUpload' | 'unrecorded';

/**
 * A materialised brief-asset entry on the client-facing Brief. A brief asset
 * is binary UI material (a logo, a photograph, an icon set) attached to a
 * brief and frozen with it; the implementing Coder bundles it into the build.
 * `source` is always present: an older server that never carried the field
 * reads back as `unrecorded`.
 */
export interface BriefAsset {
  name: string;
  latestVersion: string;
  versionCount: number;
  contentType: string;
  sizeBytes: number;
  source: AssetSource;
}

/**
 * Discriminator for the Brief event types the SDK can submit through
 * `appendEvent`. Mockup mutations flow through `appendEvent` with these values;
 * brief asset mutations (`assetAdd`, `assetRemove`) and tag mutations
 * (`tagAdd`, `tagRemove`) do likewise. `costEstimateAdd` carries the
 * metering system's live cost observations: the run's cumulative estimate
 * per background agent run, appended per meter by the runtime.
 * `todosSet` carries the run-scoped todo-list snapshot the background agents
 * author (the brief progress header series) — a full-list replacement, like
 * every other observation type with no state gate server-side.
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
  | 'tagRemove'
  | 'costEstimateAdd'
  | 'todosSet'
  | 'implementationStarted'
  | 'implementationTimeout'
  | 'implementationCompleted';

/**
 * The closed outcome vocabulary of an `implementationCompleted` event
 * (issue #1347): every exit cause of a brief-bound implementation run.
 */
export type ImplementationOutcome =
  | 'succeeded'
  | 'failed'
  | 'crashed'
  | 'timeout'
  | 'incomplete'
  | 'stopped';

/** The payload of an `implementationStarted` event: the run's boot marker. */
export interface ImplementationStartedPayload {
  agent: string;
  runId: string;
  maxLifetimeSeconds: number;
}

/** The payload of an `implementationTimeout` event: the run's deadline marker. */
export interface ImplementationTimeoutPayload {
  agent: string;
  runId: string;
}

/**
 * The payload of an `implementationCompleted` event: the run's exit
 * marker. `detail` is a short note of at most 200 characters (it may be
 * empty).
 */
export interface ImplementationCompletedPayload {
  agent: string;
  runId: string;
  outcome: ImplementationOutcome;
  detail: string;
}

/** The payload of a `costEstimateAdd` event: the run's cumulative cost observation. */
export interface CostEstimateAddPayload {
  agent: string;
  runId: string;
  runTotalMicroCredits: number;
}

/** The closed status vocabulary of a todo item. */
export type TodoStatus = 'pending' | 'in_progress' | 'done' | 'cancelled';

/** One todo item of a `todosSet` snapshot; order is identity (no item ids). */
export interface TodoItem {
  text: string;
  status: TodoStatus;
}

/**
 * The payload of a `todosSet` event: the complete todo-list snapshot. Each
 * event's `items` replace the previously materialised list wholesale; an
 * empty array is valid and clears the list.
 */
export interface TodosSetPayload {
  items: TodoItem[];
}

/**
 * The materialised todo state of a Brief: the current `items` snapshot plus
 * the `startedAt` lineage anchor — the server timestamp of the event that
 * began the current run lineage. A brief with no todos events reads back
 * with an empty `items` array and the empty-string `startedAt`.
 */
export interface BriefTodos {
  items: TodoItem[];
  startedAt: string;
}

export class BriefEvent {
  constructor(
    public readonly id: string,
    public readonly briefId: string,
    public readonly type: BriefEventType,
    public readonly author: BriefEventAuthor,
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
    public readonly tags: Record<string, string>,
    /**
     * The replayed per-agent cost estimate totals (micro-credits), folded
     * from `costEstimateAdd` events: for each agent slug, the sum over runs
     * of each run's latest cumulative. A brief with no cost events reads
     * back with an empty map.
     */
    public readonly costEstimates: Record<string, number> = {},
    /**
     * The replayed todo state, folded server-side from `todosSet` events:
     * the current `items` snapshot plus the `startedAt` lineage anchor.
     * Always present; a brief with no todos events reads back with empty
     * `items` and the empty-string `startedAt` (the HTTP repository
     * backfills absent wire values to that empty state).
     */
    public readonly todos: BriefTodos = { items: [], startedAt: '' },
    /**
     * The last non-archived state before the brief's archive transition, or
     * the empty string for a brief that was never archived — the frozen
     * tracker position of an archived brief (the brief progress header
     * series). The HTTP repository backfills an absent wire value (an older
     * server never carries it) to the empty string.
     */
    public readonly stateBeforeArchive = ''
  ) {}
}
