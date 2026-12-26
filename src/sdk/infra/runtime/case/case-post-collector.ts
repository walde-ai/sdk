import { createHash } from 'node:crypto';

import type { CollectedCasePosts, DroppedStepPost, StepPost } from '@/sdk/domain/entities/case/step-post';
import {
  MAX_DROPPED_POSTS,
  checkStepFile,
  checkStepPost,
  refusalOfPosts,
  type StepPostDraft,
  type StepPostRefusal,
} from '@/sdk/domain/entities/case/step-post-rules';
import type { NewTaskCaseFile } from '@/sdk/domain/entities/task-case';
import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import { toError, thrownText } from '@/sdk/domain/entities/thrown-error';
import { maskStepSecrets } from '@/sdk/domain/entities/workflow/mask-step-secrets';
import { WaldeCaseError } from '@/sdk/domain/errors';
import type { StepCaseFileUpload, UploadedStepCaseFile } from '@/sdk/domain/ports/out/step-case-files';

type Upload = (file: StepCaseFileUpload) => Promise<UploadedStepCaseFile>;

/** A post in its place. A file has its place while it is uploaded, and no id yet. */
interface PostEntry {
  readonly post: StepPost;
  readonly uploading: boolean;
}

/** As long as the id of a file, so that a file has its size among the posts before the platform gave it one. */
const ID_TO_COME = '0'.repeat(32);

/**
 * Collects what one invocation posts to its case, under the rules that need
 * no knowledge of the case. The runtime makes one for each invocation,
 * because a process can run several at a time, and closes it when it stops
 * waiting for the handler. The handler itself can go on after that, as one
 * does that has reached its timeout.
 */
export class CasePostCollector {
  private entries: PostEntry[] = [];
  private readonly dropped: DroppedStepPost[] = [];
  /** By name, content type and contents, so that the same file is uploaded and posted once. */
  private readonly files = new Map<string, Promise<string>>();
  private closed = false;

  constructor(private readonly logger: ITaskLogger) {}

  /** Keeps a post, and answers it as it is sent. Null when it was dropped, which the log says. */
  add(draft: StepPostDraft): StepPost | null {
    if (this.closed) {
      this.logger.warn('Case post dropped: the handler had ended. Await everything that posts to the case.', { kind: draft.kind });
      return null;
    }
    const checked = checkStepPost(withoutSecrets(draft));
    if (!checked.ok) {
      return this.drop(draft.kind, checked.refusal);
    }
    const { post } = checked;
    const entries = [...this.entries.filter((entry) => !replaces(post, entry.post)), { post, uploading: false }];
    const refusal = refusalOfPosts(entries.map((entry) => entry.post));
    if (refusal !== null) {
      return this.drop(draft.kind, refusal);
    }
    this.entries = entries;
    return post;
  }

  /**
   * Uploads a file and keeps its post. The same file is posted once, and one
   * that the case has already is not posted. The place of a file is taken
   * before its upload, so parallel calls cannot take more than there are.
   */
  attach(file: NewTaskCaseFile, upload: Upload): Promise<string> {
    const attached = this.attachOnce(file, upload);
    // A rejection that nobody awaits ends the process, and with it every other run in it. The caller still gets it.
    void this.reportFailure(attached);
    return attached;
  }

  /** Ends the collection. What is posted later, and a file that is still uploading, does not count. */
  close(): CollectedCasePosts {
    this.closed = true;
    const unfinished = this.entries.filter(({ uploading }) => uploading).length;
    if (unfinished > 0) {
      this.logger.warn('Case files not attached: the handler ended before their upload. Await attachFile.', { files: unfinished });
    }
    return this.collected();
  }

  /** What the invocation has posted so far. */
  collected(): CollectedCasePosts {
    return {
      posts: this.entries.flatMap(({ post, uploading }) => (uploading ? [] : [post])),
      droppedPosts: [...this.dropped],
    };
  }

  private async attachOnce(file: NewTaskCaseFile, upload: Upload): Promise<string> {
    const checked = checkedUpload(file);
    const key = JSON.stringify([checked.name, checked.contentType, checked.sha256]);
    const earlier = this.files.get(key);
    if (earlier !== undefined) {
      return await earlier;
    }
    const attached = this.uploadInPlace(checked, upload);
    this.files.set(key, attached);
    try {
      return await attached;
    } catch (error) {
      // The handler can try the same file again.
      this.files.delete(key);
      throw error;
    }
  }

  private async uploadInPlace(file: StepCaseFileUpload, upload: Upload): Promise<string> {
    if (this.closed) {
      throw new WaldeCaseError('step-ended', STEP_ENDED);
    }
    const place: PostEntry = { post: { kind: 'file', fileId: ID_TO_COME, name: file.name }, uploading: true };
    const entries = [...this.entries, place];
    const refusal = refusalOfPosts(entries.map((entry) => entry.post));
    if (refusal !== null) {
      throw new WaldeCaseError('too-many-posts', refusal.message);
    }
    this.entries = entries;
    let uploaded: UploadedStepCaseFile;
    try {
      uploaded = await upload(file);
    } catch (error) {
      this.settle(place, null);
      throw error;
    }
    const { kind, fileId } = uploaded;
    this.settle(place, kind === 'attached' ? null : { kind: 'file', fileId, name: file.name });
    return fileId;
  }

  /** Puts the post of a file in the place that was kept for it, or gives the place back. */
  private settle(place: PostEntry, post: StepPost | null): void {
    this.entries = this.entries.flatMap((entry) => {
      if (entry !== place) {
        return [entry];
      }
      return post === null ? [] : [{ post, uploading: false }];
    });
  }

  private drop(kind: StepPost['kind'], refusal: StepPostRefusal): null {
    this.logger.warn('Case post dropped', { kind, code: refusal.code, reason: refusal.message });
    if (this.dropped.length < MAX_DROPPED_POSTS) {
      this.dropped.push({ kind, ...refusal });
    }
    return null;
  }

  private async reportFailure(attached: Promise<string>): Promise<void> {
    try {
      await attached;
    } catch (error) {
      this.logger.warn('Case file not attached', { reason: thrownText(toError(error)) });
    }
  }
}

const STEP_ENDED = 'This attempt has ended, so it can no longer use the files of its case.';

/** A title, a category and each tag have one value, so the last one counts. */
function replaces(post: StepPost, earlier: StepPost): boolean {
  switch (post.kind) {
    case 'title':
    case 'category':
      return earlier.kind === post.kind;
    case 'tag':
      return earlier.kind === 'tag' && earlier.key === post.key;
    case 'comment':
    case 'file':
      return false;
  }
}

/** The members of a post without what the step was given to keep to itself, which an error that it quotes can name. */
function withoutSecrets<T extends object>(members: T): T {
  return Object.fromEntries(Object.entries(members).map(([name, value]) => [name, typeof value === 'string' ? maskStepSecrets(value) : value])) as T;
}

/** A file as it is uploaded. Throws `WaldeCaseError` for one that breaks a rule. */
export function checkedUpload({ name, contentType, body }: NewTaskCaseFile): StepCaseFileUpload {
  const bytes = bytesOf(body);
  const checked = checkStepFile({ ...withoutSecrets({ name, contentType }), sizeBytes: bytes.byteLength });
  if (!checked.ok) {
    throw new WaldeCaseError('invalid-file', checked.refusal.message);
  }
  return { ...checked.file, body: bytes, sha256: createHash('sha256').update(bytes).digest('hex') };
}

function bytesOf(body: unknown): Uint8Array {
  if (typeof body === 'string') {
    return new TextEncoder().encode(body);
  }
  if (body instanceof Uint8Array) {
    return body;
  }
  throw new WaldeCaseError('invalid-file', 'The body of a file is a Uint8Array or a text.');
}
