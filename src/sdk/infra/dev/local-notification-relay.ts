import {
  IWaldeCloudConfigSource,
  WaldeCloudLoadedConfig,
} from '@/sdk/domain/ports/out/walde-cloud-config-source';

/**
 * The local-development notification relay and event bus.
 *
 * The production deploy path (`DeployCloudApis`) injects
 * `WALDE_NOTIFICATION_TOPIC_ARN`, `WALDE_TENANT_ID` and `WALDE_SITE_ID`
 * into every user Cloud Lambda; the local API server (`WaldeDevServer`,
 * booted by `walde dev`) runs the same handlers in a plain Node process
 * where none exists. Rather than letting the documented no-argument
 * `MakeWaldeCloud()` throw — and rather than faking the environment —
 * the dev server injects the source below through the factory's
 * composition seam (`setDefaultWaldeCloudConfigSource`) before any user
 * handler module loads, so the environment-loading code
 * (`EnvWaldeCloudConfigSource`) is never exercised locally. The source
 * carries the sentinel topic ARN, and `MakeWaldeCloud` recognizes that
 * sentinel and publishes through the log-based `ConsoleEventPublisher`
 * instead of SNS. The relay is therefore mocked exactly at the publish
 * seam: events are visible in the `[api]` console stream and never leave
 * the machine. A notification is logged; an application event is handed to
 * the local event dispatcher the dev server installs, which delivers it to
 * the subscribed tasks of the process.
 */

/**
 * The sentinel topic ARN carried by the local relay configuration. ARN-shaped
 * but non-routable (partition `local`, account `000000000000`), so it passes
 * the same non-empty validation as a real ARN while never being confusable
 * with one.
 */
export const LOCAL_NOTIFICATION_TOPIC_ARN =
  'arn:aws:sns:local:000000000000:walde-local-dev-events';

/**
 * The sentinel tenant id carried by the local relay configuration. Local
 * notifications target `tenant:local-dev-tenant`.
 */
export const LOCAL_TENANT_ID = 'local-dev-tenant';

/**
 * The site a local run stands for: the dev server has no site of AWS its
 * own. It is the `siteId` of the local configuration, so an application
 * event published under `walde dev` targets `site:local-dev-site`, and it
 * names the queue of every record the dev server builds for a Task's
 * trigger, derived exactly as the platform derives it.
 */
export const LOCAL_SITE_ID = 'local-dev-site';

/**
 * The local stand-in for the deploy path's notification configuration:
 * a source that carries the sentinel pair and the local site, and nothing
 * else. It never reads and never writes the process environment, so
 * installing it (which `WaldeDevServer.start()` does before user handler
 * modules load) exercises none of the environment-loading code path.
 */
export class LocalWaldeCloudConfigSource implements IWaldeCloudConfigSource {
  load(): WaldeCloudLoadedConfig {
    return {
      topicArn: LOCAL_NOTIFICATION_TOPIC_ARN,
      tenantId: LOCAL_TENANT_ID,
      siteId: LOCAL_SITE_ID,
    };
  }
}
