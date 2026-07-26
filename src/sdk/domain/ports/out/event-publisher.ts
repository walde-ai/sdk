import { WaldeCloudEvent } from '@/sdk/domain/entities/walde-cloud-event';

/**
 * Output port for publishing one notification event to the site's
 * `{siteId}-events` SNS topic.
 *
 * The producer sets the `op` SNS message attribute alongside the envelope
 * body for observability and future filtering. Implementations are expected
 * to fail (reject) on a transient AWS error so the caller's `Result` surfaces
 * it; a missing/invalid topic ARN is treated as a configuration error and is
 * surfaced before the publish is attempted.
 */
export interface IEventPublisher {
  /**
   * Publish one event.
   *
   * @param event - The event value object (carries the serialized body and op).
   */
  publish(event: WaldeCloudEvent): Promise<void>;
}
