import { Future, Result, ok, err } from '@/std';

import {
  ConversationResourceSummary,
  ConversationResourceAddInput,
  ConversationResourceAddResult,
} from '@/sdk/domain/entities/conversation-resource';
import { HttpConversationResourcesRepository } from '@/sdk/infra/adapters/repositories/http-conversation-resources-repo';
import type { WaldeAdmin } from './walde-admin-future';

/** The pending operation a cloned future carries (`briefs.forProject`'s immutable-future pattern). */
type PendingConversationResourcesOp =
  | { readonly kind: 'list' }
  | { readonly kind: 'add'; readonly input: ConversationResourceAddInput };

/**
 * The container-facing context surface (spec
 * `issues/2026-11-01-chat-context-04-context-acquisition`):
 * `conversationResources().list()` answers the conversation's declared
 * context; `conversationResources().add({ type, id })` adds one
 * resource and answers the materialization bundle — the credentials the
 * clone consumes and the kind-owned access description the
 * `conversation_add_resource` tool delivers verbatim. Backed by
 * `GET`/`POST /v1/conversation-resources` behind the chat-bound run
 * token the container's SDK client already presents. The future itself
 * is pure navigation; `list`/`add` clone it with the pending op and
 * `resolve()` executes it.
 */
export class ConversationResourcesFuture extends Future<
  ConversationResourceSummary[] | ConversationResourceAddResult,
  WaldeAdmin
> {
  constructor(config: {
    parent: WaldeAdmin;
    conversationResourcesRepo: HttpConversationResourcesRepository;
    op?: PendingConversationResourcesOp;
  }) {
    super({ parent: config.parent });
    this.conversationResourcesRepo = config.conversationResourcesRepo;
    this.op = config.op;
  }

  private readonly conversationResourcesRepo: HttpConversationResourcesRepository;
  private readonly op: PendingConversationResourcesOp | undefined;

  /** Clones the future with the listing request, resolved lazily. */
  list(): ConversationResourcesFuture {
    return new ConversationResourcesFuture({
      parent: this.parent as WaldeAdmin,
      conversationResourcesRepo: this.conversationResourcesRepo,
      op: { kind: 'list' },
    });
  }

  /** Clones the future with the add request, resolved lazily (credentials re-minted on every answer). */
  add(input: ConversationResourceAddInput): ConversationResourcesFuture {
    return new ConversationResourcesFuture({
      parent: this.parent as WaldeAdmin,
      conversationResourcesRepo: this.conversationResourcesRepo,
      op: { kind: 'add', input },
    });
  }

  async resolve(): Promise<Result<ConversationResourceSummary[] | ConversationResourceAddResult, string>> {
    if (this.op === undefined) {
      throw new Error('ConversationResourcesFuture is not directly resolvable — call list or add');
    }
    try {
      if (this.op.kind === 'list') {
        return ok(await this.conversationResourcesRepo.list());
      }
      if (this.op.input.id === '') {
        return err('id must be a non-empty string');
      }
      return ok(await this.conversationResourcesRepo.add(this.op.input));
    } catch (error: unknown) {
      return err(error instanceof Error ? error.message : String(error));
    }
  }
}
