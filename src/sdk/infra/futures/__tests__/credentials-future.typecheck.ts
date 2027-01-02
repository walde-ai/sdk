import { err, ok, type Future, type Result } from '@/std';
import type { Credentials } from '@/sdk/domain/entities';
import type { CredentialsFailureCode } from '@/sdk/domain/entities/credentials-failure';
import { CredentialsFuture } from '../credentials-future';
import type { WaldeAdmin } from '../walde-admin-future';

/** The code of a failure comes beside the text: whoever names the types of before compiles as before. */
export async function readsTheText(admin: WaldeAdmin): Promise<string> {
  const given: Future<string, WaldeAdmin> = admin.credentials().getToken();
  const token: Result<string, any> = await given.resolve();
  const credentials: Result<Credentials, any> = await admin.credentials().get().resolve();
  let renewed = (await admin.credentials().refresh().resolve()) as Result<Credentials, string>;
  renewed = credentials;
  const text: string = renewed.isErr() ? renewed.error : renewed.unwrap().idToken;
  return token.isOk() ? token.value : text;
}

/** A variable whose type comes from the chain takes the plain results that it took before. */
export async function fallsBack(admin: WaldeAdmin, own: Future<string, WaldeAdmin>): Promise<string> {
  let credentials = await admin.credentials().get().resolve();
  if (credentials.isErr()) {
    credentials = err('My own text');
  }
  let future = admin.credentials().getToken();
  future = own;
  let token = await future.resolve();
  token = ok('my own token');
  return credentials.isErr() ? credentials.error : token.unwrap();
}

/** Who extends the chain with the types of before still does. */
export class OwnChain extends CredentialsFuture {
  getToken(): Future<string, WaldeAdmin> {
    return super.getToken();
  }

  async resolve(): Promise<Result<Credentials, any>> {
    return err('My own text');
  }
}

export async function readsTheCode(admin: WaldeAdmin): Promise<CredentialsFailureCode | undefined> {
  const result = await admin.credentials().getToken().resolve();
  if (result.isOk()) {
    const token: string = result.unwrap();
    return token === '' ? 'no-credentials' : undefined;
  }
  return result.code;
}

export async function narrowsByTheFailure(admin: WaldeAdmin): Promise<CredentialsFailureCode | undefined> {
  const result = await admin.credentials().get().resolve();
  return result.isErr() ? result.code : undefined;
}
