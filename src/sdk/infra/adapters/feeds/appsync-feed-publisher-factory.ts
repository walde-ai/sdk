import type { ITaskLogger } from '@/sdk/domain/entities/task-context';
import type { IFeedPublisher, IFeedPublisherFactory } from '@/sdk/domain/ports/out/feed-publisher';
import { AppSyncFeedPublisher, type AppSyncFeedPublisherDependencies } from './appsync-feed-publisher';

/** The variable a deploy sets, on a site with feeds, to the host messages are published to. */
export const FEEDS_HOST_VARIABLE = 'WALDE_FEEDS_HOST';

export interface AppSyncFeedPublisherFactoryDependencies extends Omit<AppSyncFeedPublisherDependencies, 'host' | 'logger'> {
  readonly readEnvironment: (name: string) => string | undefined;
}

/** Builds the publisher of a deployed Lambda, which reads its host from the Lambda's environment. */
export class AppSyncFeedPublisherFactory implements IFeedPublisherFactory {
  constructor(private readonly dependencies: AppSyncFeedPublisherFactoryDependencies) {}

  publisher(logger: ITaskLogger): IFeedPublisher {
    const { readEnvironment, ...rest } = this.dependencies;
    return new AppSyncFeedPublisher({ ...rest, host: readEnvironment(FEEDS_HOST_VARIABLE), logger });
  }
}
