import { describe, expect, it } from 'vitest';

import {
  WaldeUserPoolEngineError,
  WaldeUserPoolUserError,
} from '@/sdk/domain/errors';
import {
  CognitoUserPoolAdminEngine,
  type CognitoIdpModule,
} from '../cognito-user-pool-admin-engine';

class FakeCommand {
  constructor(
    public readonly commandName: string,
    public readonly input: Record<string, unknown>,
  ) {}
}

function makeFakeModule(
  onSend: (command: FakeCommand) => Promise<unknown>,
): {
  readonly mod: CognitoIdpModule;
  readonly sent: FakeCommand[];
  readonly clientRegions: string[];
} {
  const sent: FakeCommand[] = [];
  const clientRegions: string[] = [];

  function cmd(name: string) {
    return class extends FakeCommand {
      constructor(input: Record<string, unknown>) {
        super(name, input);
      }
    };
  }

  class FakeClient {
    constructor(config: { region: string }) {
      clientRegions.push(config.region);
    }
    async send(command: unknown): Promise<unknown> {
      const fake = command as FakeCommand;
      sent.push(fake);
      return await onSend(fake);
    }
  }

  const mod: CognitoIdpModule = {
    CognitoIdentityProviderClient: FakeClient,
    AdminGetUserCommand: cmd('AdminGetUserCommand'),
    AdminListGroupsForUserCommand: cmd('AdminListGroupsForUserCommand'),
    ListUsersCommand: cmd('ListUsersCommand'),
    ListUsersInGroupCommand: cmd('ListUsersInGroupCommand'),
    AdminCreateUserCommand: cmd('AdminCreateUserCommand'),
    AdminUpdateUserAttributesCommand: cmd('AdminUpdateUserAttributesCommand'),
    AdminAddUserToGroupCommand: cmd('AdminAddUserToGroupCommand'),
    AdminRemoveUserFromGroupCommand: cmd('AdminRemoveUserFromGroupCommand'),
    AdminDisableUserCommand: cmd('AdminDisableUserCommand'),
    AdminEnableUserCommand: cmd('AdminEnableUserCommand'),
    AdminUserGlobalSignOutCommand: cmd('AdminUserGlobalSignOutCommand'),
    AdminResetUserPasswordCommand: cmd('AdminResetUserPasswordCommand'),
    AdminDeleteUserCommand: cmd('AdminDeleteUserCommand'),
  };

  return { mod, sent, clientRegions };
}

function awsError(name: string, message: string): Error {
  const error = new Error(message);
  error.name = name;
  return error;
}

describe('CognitoUserPoolAdminEngine', () => {
  it('lazily loads the Cognito module on first call, caches the client, and maps custom attributes and group pages', async () => {
    let loadCount = 0;
    const { mod, sent, clientRegions } = makeFakeModule(async (command) => {
      if (command.commandName === 'AdminGetUserCommand') {
        return {
          Username: 'alice@example.com',
          Enabled: true,
          UserStatus: 'CONFIRMED',
          UserCreateDate: new Date('2026-12-13T10:00:00.000Z'),
          UserLastModifiedDate: new Date('2026-12-13T11:00:00.000Z'),
          UserAttributes: [
            { Name: 'sub', Value: 'sub-alice' },
            { Name: 'email', Value: 'alice@example.com' },
            { Name: 'email_verified', Value: 'true' },
            { Name: 'name', Value: 'Alice' },
            { Name: 'locale', Value: 'it' },
            { Name: 'custom:plan', Value: 'pro' },
          ],
        };
      }
      if (command.commandName === 'AdminListGroupsForUserCommand') {
        if (command.input.NextToken === undefined) {
          return { Groups: [{ GroupName: 'admin' }], NextToken: 'tok-2' };
        }
        return { Groups: [{ GroupName: 'editor' }] };
      }
      return {};
    });

    const engine = new CognitoUserPoolAdminEngine({
      poolName: 'users',
      userPoolId: 'eu-central-1_abc123',
      region: 'eu-central-1',
      moduleLoader: async () => {
        loadCount += 1;
        return mod;
      },
    });

    // Not loaded before first call.
    expect(loadCount).toBe(0);
    expect(clientRegions).toEqual([]);

    const result = await engine.getUser({ by: 'email', value: 'alice@example.com' });
    expect(result.isOk()).toBe(true);
    const userOpt = result.unwrap();
    expect(userOpt.isSome()).toBe(true);
    const user = userOpt.isSome() ? userOpt.value : (null as never);
    expect(user).toEqual({
      id: 'sub-alice',
      username: 'alice@example.com',
      email: 'alice@example.com',
      emailVerified: true,
      name: 'Alice',
      language: 'it',
      status: 'confirmed',
      enabled: true,
      attributes: { plan: 'pro' },
      groups: ['admin', 'editor'],
      createdAt: '2026-12-13T10:00:00.000Z',
      updatedAt: '2026-12-13T11:00:00.000Z',
    });
    expect(clientRegions).toEqual(['eu-central-1']);
    expect(sent.map((c) => c.commandName)).toEqual([
      'AdminGetUserCommand',
      'AdminListGroupsForUserCommand',
      'AdminListGroupsForUserCommand',
    ]);
  });

  it('resolves { by: id } through ListUsers(Filter: sub = "...") before calling the admin command', async () => {
    const { mod, sent } = makeFakeModule(async (command) => {
      if (command.commandName === 'ListUsersCommand') {
        return { Users: [{ Username: 'alice@example.com' }] };
      }
      return {};
    });

    const engine = new CognitoUserPoolAdminEngine({
      poolName: 'users',
      userPoolId: 'eu-central-1_abc123',
      region: 'eu-central-1',
      moduleLoader: async () => mod,
    });

    const result = await engine.disableUser({ by: 'id', value: 'sub-alice' });
    expect(result.isOk()).toBe(true);
    expect(sent).toEqual([
      expect.objectContaining({
        commandName: 'ListUsersCommand',
        input: {
          UserPoolId: 'eu-central-1_abc123',
          Filter: 'sub = "sub-alice"',
          Limit: 1,
        },
      }),
      expect.objectContaining({
        commandName: 'AdminDisableUserCommand',
        input: {
          UserPoolId: 'eu-central-1_abc123',
          Username: 'alice@example.com',
        },
      }),
    ]);
  });

  it('sends AdminCreateUser without TemporaryPassword/MessageAction and with email_verified true and custom: prefix', async () => {
    const { mod, sent } = makeFakeModule(async () => ({
      User: {
        Username: 'bob@example.com',
        Enabled: true,
        UserStatus: 'FORCE_CHANGE_PASSWORD',
        UserCreateDate: new Date('2026-12-13T10:00:00.000Z'),
        UserLastModifiedDate: new Date('2026-12-13T10:00:00.000Z'),
        Attributes: [
          { Name: 'sub', Value: 'sub-bob' },
          { Name: 'email', Value: 'bob@example.com' },
          { Name: 'email_verified', Value: 'true' },
          { Name: 'name', Value: 'Bob' },
          { Name: 'locale', Value: 'en-GB' },
          { Name: 'custom:plan', Value: 'starter' },
        ],
      },
    }));

    const engine = new CognitoUserPoolAdminEngine({
      poolName: 'users',
      userPoolId: 'eu-central-1_abc123',
      region: 'eu-central-1',
      moduleLoader: async () => mod,
    });

    const created = await engine.createUser({
      email: 'bob@example.com',
      name: 'Bob',
      language: 'en',
      attributes: { plan: 'starter' },
    });
    expect(created.isOk()).toBe(true);
    expect(created.unwrap().status).toBe('invited');
    // A form that nobody set as a language of Walde is no language.
    expect(created.unwrap().language).toBeUndefined();
    expect(sent[0].input).toEqual({
      UserPoolId: 'eu-central-1_abc123',
      Username: 'bob@example.com',
      UserAttributes: [
        { Name: 'email', Value: 'bob@example.com' },
        { Name: 'email_verified', Value: 'true' },
        { Name: 'name', Value: 'Bob' },
        { Name: 'locale', Value: 'en' },
        { Name: 'custom:plan', Value: 'starter' },
      ],
    });
    expect(sent[0].input).not.toHaveProperty('TemporaryPassword');
    expect(sent[0].input).not.toHaveProperty('MessageAction');
  });

  it('writes only the language when an update names nothing else', async () => {
    const { mod, sent } = makeFakeModule(async () => ({}));
    const engine = new CognitoUserPoolAdminEngine({ poolName: 'users', userPoolId: 'eu-central-1_abc123', region: 'eu-central-1', moduleLoader: async () => mod });

    const updated = await engine.updateUserAttributes({ identity: { by: 'email', value: 'bob@example.com' }, name: undefined, language: 'it', attributes: {} });

    expect(updated.isOk()).toBe(true);
    expect(sent.map(({ commandName, input }) => [commandName, input])).toEqual([
      ['AdminUpdateUserAttributesCommand', { UserPoolId: 'eu-central-1_abc123', Username: 'bob@example.com', UserAttributes: [{ Name: 'locale', Value: 'it' }] }],
    ]);
  });

  it('maps UserNotFoundException, UsernameExistsException, missing group, and AccessDeniedException cleanly', async () => {
    let nextError: Error = awsError('UserNotFoundException', 'User does not exist.');
    const { mod } = makeFakeModule(async () => {
      throw nextError;
    });

    const engine = new CognitoUserPoolAdminEngine({
      poolName: 'users',
      userPoolId: 'eu-central-1_abc123',
      region: 'eu-central-1',
      moduleLoader: async () => mod,
    });

    // getUser returns ok(none()) on UserNotFoundException.
    const getMissing = await engine.getUser({ by: 'email', value: 'missing@example.com' });
    expect(getMissing.isOk()).toBe(true);
    expect(getMissing.unwrap().isNone()).toBe(true);

    // deleteUser maps UserNotFoundException -> WaldeUserPoolUserError('user-not-found').
    const delMissing = await engine.deleteUser({ by: 'email', value: 'missing@example.com' });
    expect(delMissing.isErr()).toBe(true);
    expect(delMissing.error).toBeInstanceOf(WaldeUserPoolUserError);
    expect((delMissing.error as WaldeUserPoolUserError).reason).toBe('user-not-found');

    // createUser maps UsernameExistsException -> WaldeUserPoolUserError('user-exists').
    nextError = awsError('UsernameExistsException', 'User already exists.');
    const exists = await engine.createUser({
      email: 'dup@example.com',
      name: undefined,
      language: undefined,
      attributes: {},
    });
    expect(exists.isErr()).toBe(true);
    expect(exists.error).toBeInstanceOf(WaldeUserPoolUserError);
    expect((exists.error as WaldeUserPoolUserError).reason).toBe('user-exists');

    // addUserToGroup maps ResourceNotFoundException -> group-not-found.
    nextError = awsError('ResourceNotFoundException', 'Group not found.');
    const missingGroup = await engine.addUserToGroup({
      identity: { by: 'email', value: 'a@example.com' },
      groupName: 'ghost',
    });
    expect(missingGroup.isErr()).toBe(true);
    expect(missingGroup.error).toBeInstanceOf(WaldeUserPoolUserError);
    expect((missingGroup.error as WaldeUserPoolUserError).reason).toBe('group-not-found');

    // IAM AccessDeniedException -> WaldeUserPoolEngineError carrying errorName.
    nextError = awsError('AccessDeniedException', 'Not authorized to perform AdminDeleteUser.');
    const denied = await engine.deleteUser({ by: 'email', value: 'a@example.com' });
    expect(denied.isErr()).toBe(true);
    expect(denied.error).toBeInstanceOf(WaldeUserPoolEngineError);
    expect((denied.error as WaldeUserPoolEngineError).errorName).toBe('AccessDeniedException');
  });
});
