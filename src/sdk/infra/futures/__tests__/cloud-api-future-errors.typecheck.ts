import type { Result } from '@/std';
import type { WaldeCloudApiError, WaldeError } from '@/sdk/domain/errors';
import type { CloudApiCallFuture } from '../cloud-api-future';

type Equals<A, B> = (<T>() => T extends A ? 1 : 2) extends <T>() => T extends B ? 1 : 2 ? true : false;
const assertTrue = <T extends true>(): T => true as T;

declare const call: CloudApiCallFuture<{ id: string }>;

// #1882: resolve() keeps its string failure; resolveDetailed() answers the structured error.
type Plain = Awaited<ReturnType<typeof call.resolve>>;
type Detailed = Awaited<ReturnType<typeof call.resolveDetailed>>;
assertTrue<Equals<Plain, Result<{ id: string }, string>>>();
assertTrue<Equals<Detailed, Result<{ id: string }, WaldeCloudApiError>>>();

declare const failure: WaldeCloudApiError;
const id: string | undefined = failure.errorId;
const status: number | undefined = failure.statusCode;
const metadata: Readonly<Record<string, unknown>> = failure.metadata;
void id;
void status;
void metadata;

// #1959: the cause of a call without an answer.
assertTrue<Equals<typeof failure.cause, WaldeError | undefined>>();
