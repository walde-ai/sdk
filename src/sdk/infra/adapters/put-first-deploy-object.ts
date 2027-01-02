import { HeadObjectCommand } from '@aws-sdk/client-s3';
import type { PutObjectCommandInput, PutObjectCommandOutput, S3Client } from '@aws-sdk/client-s3';

import { WaldeNewerContentKeptError, WaldeSystemError } from '@/sdk/domain/errors';
import { putObjectIf } from '@/sdk/infra/adapters/put-object-if';
import type { ConditionalPutAnswer } from '@/sdk/infra/adapters/put-object-if';

/**
 * The user metadata of an object that a first deploy brought from the
 * platform's starter. S3 replaces the metadata with the object, so every
 * later push takes the mark off, also one from a client that does not know it.
 */
const ORIGIN_METADATA_KEY = 'walde-origin';
const STARTER_ORIGIN = 'starter';

/** How often an object of the starter may change under the deploy's hands, which only another first deploy does. */
const REPLACE_ATTEMPTS = 3;

/** Whose object the bucket holds. */
type ObjectSighting =
  | { readonly kind: 'starter'; readonly etag: string }
  | { readonly kind: 'pushed' }
  /** The upload role has no right to read, as on a site that was not reprovisioned since the right exists. */
  | { readonly kind: 'unreadable' };

/**
 * Puts one object of a project's first deploy, which replaces nothing that
 * somebody pushed: it writes a missing object, and it replaces one that an
 * earlier first deploy brought from the platform's starter. The second write
 * names the ETag that carried the mark, so a push in between is kept.
 *
 * @throws `WaldeNewerContentKeptError` when somebody pushed the object, or
 * when nothing tells whose it is
 * @throws `WaldeSystemError` when an answer of S3 was lost and the object
 * cannot be told apart from this deploy's own
 */
export async function putFirstDeployObject(input: {
  readonly client: Pick<S3Client, 'send'>;
  readonly object: PutObjectCommandInput;
  /** Whether the object is the platform's starter, and not of a commit that somebody pushed before the first deploy. */
  readonly isStarter: boolean;
}): Promise<PutObjectCommandOutput> {
  const { client, isStarter } = input;
  const object = isStarter ? { ...input.object, Metadata: { [ORIGIN_METADATA_KEY]: STARTER_ORIGIN } } : input.object;
  let answer = await putObjectIf(client, object, { kind: 'absent' });
  for (let attempt = 0; attempt < REPLACE_ATTEMPTS; attempt += 1) {
    if (answer.kind === 'written') {
      return answer.output;
    }
    const sighting = await sightingOf(client, object);
    if (sighting.kind !== 'starter') {
      throw isOwnWritePossible({ answer, sighting, isStarter }) ? lostAnswerError(object) : new WaldeNewerContentKeptError('cloud-code');
    }
    answer = await putObjectIf(client, object, { kind: 'etag', etag: sighting.etag });
  }
  if (answer.kind === 'written') {
    return answer.output;
  }
  throw new WaldeSystemError('The cloud code of the site changed with every attempt to replace it. Push again to publish.', undefined, { bucketName: object.Bucket, key: object.Key });
}

/** Whether the object that refused the write can be the one that this deploy wrote, after S3's first answer was lost. */
function isOwnWritePossible({ answer, sighting, isStarter }: {
  readonly answer: ConditionalPutAnswer;
  readonly sighting: ObjectSighting;
  readonly isStarter: boolean;
}): boolean {
  // An object of the starter would carry the mark.
  const isToldApart = sighting.kind === 'pushed' && isStarter;
  return answer.kind !== 'refused' && !isToldApart;
}

async function sightingOf(client: Pick<S3Client, 'send'>, { Bucket, Key }: PutObjectCommandInput): Promise<ObjectSighting> {
  try {
    const { ETag, Metadata } = await client.send(new HeadObjectCommand({ Bucket, Key }));
    return Metadata?.[ORIGIN_METADATA_KEY] === STARTER_ORIGIN && ETag !== undefined
      ? { kind: 'starter', etag: ETag.replaceAll('"', '') }
      : { kind: 'pushed' };
  } catch (error) {
    // The answer to a HEAD has no body, so its status is all that says why.
    // S3 answers a missing object with 403 too, to a role that may not list.
    if ((error as { readonly $metadata?: { readonly httpStatusCode?: number } }).$metadata?.httpStatusCode === 403) {
      return { kind: 'unreadable' };
    }
    throw error;
  }
}

function lostAnswerError(object: PutObjectCommandInput): WaldeSystemError {
  return new WaldeSystemError(
    'The answer of S3 to the upload of the cloud code was lost, so it is unknown whether the site has the cloud code of this deploy or of an earlier push. Push again to publish.',
    undefined,
    { bucketName: object.Bucket, key: object.Key },
  );
}
