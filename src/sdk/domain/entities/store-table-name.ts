/**
 * The full name of the DynamoDB table the platform creates for one store of
 * one site: the site id, the `store` marker and the store name, joined with
 * dashes. The deploy names the table with this function and injects the site
 * id into every user Lambda as `WALDE_SITE_ID`, so the SDK derives the same
 * name at run time.
 *
 * `packages/api` mirrors this function (it cannot import the SDK) and a
 * parity test pins the two to each other. Keep this module free of imports so
 * that test can load it on its own.
 */
export function storeTableName(siteId: string, name: string): string {
  return `${siteId}-store-${name}`;
}
