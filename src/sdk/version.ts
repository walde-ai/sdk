/**
 * The version of this SDK package. release-please bumps it with
 * `package.json` (an `extra-files` entry of release-please-config.json), and
 * the pipeline's dev publish (tools/scripts/publish-dev-prerelease.mjs)
 * stamps the dev version before it rebuilds the package. The workspace
 * scaffold pins the Walde clients a project installs to this version.
 */
export const WALDE_SDK_VERSION = '0.11.0'; // x-release-please-version
