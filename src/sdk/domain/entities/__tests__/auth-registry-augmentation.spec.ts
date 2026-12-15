import * as path from 'path';
import * as ts from 'typescript';
import { describe, expect, it } from 'vitest';

const SDK_ROOT = path.resolve(__dirname, '../../../../..');

function typecheckVirtualFile(source: string): string[] {
  const virtualFilePath = path.join(
    SDK_ROOT,
    'src/sdk/domain/entities/__tests__/__virtual_augmented_auth.ts',
  );
  const configPath = path.join(SDK_ROOT, 'tsconfig.json');
  const configResult = ts.readConfigFile(configPath, ts.sys.readFile);
  const parsed = ts.parseJsonConfigFileContent(configResult.config, ts.sys, SDK_ROOT);

  const compilerHost = ts.createCompilerHost(parsed.options);
  const originalGetSourceFile = compilerHost.getSourceFile.bind(compilerHost);
  compilerHost.getSourceFile = (fileName, languageVersion, onError, shouldCreateNew) => {
    if (path.resolve(fileName) === virtualFilePath) {
      return ts.createSourceFile(fileName, source, languageVersion);
    }
    return originalGetSourceFile(fileName, languageVersion, onError, shouldCreateNew);
  };
  const originalFileExists = compilerHost.fileExists.bind(compilerHost);
  compilerHost.fileExists = (fileName) => {
    if (path.resolve(fileName) === virtualFilePath) {
      return true;
    }
    return originalFileExists(fileName);
  };

  const program = ts.createProgram([virtualFilePath], { ...parsed.options, noEmit: true }, compilerHost);
  const diagnostics = ts
    .getPreEmitDiagnostics(program)
    .filter((d) => d.file !== undefined && path.resolve(d.file.fileName) === virtualFilePath);

  return diagnostics.map((d) => {
    const pos = d.file!.getLineAndCharacterOfPosition(d.start!);
    return `L${pos.line + 1}: TS${d.code} ${ts.flattenDiagnosticMessageText(d.messageText, ' ')}`;
  });
}

describe('WaldeApi.user() and WaldeAuth with augmented WaldeUserPoolRegistry', () => {
  it('resolves omitted auth, optional, groups, allGroups, users, public, and multi-pool anyOf inside subclass methods', () => {
    const errors = typecheckVirtualFile(`
import type { Option } from '@/std';
import { WaldeApi } from '@/sdk/domain/entities/api';
import { WaldeAuth } from '@/sdk/domain/entities/auth-rule';
import type { WaldeUser } from '@/sdk/domain/entities/auth/walde-user';
import { WaldeUserAttribute } from '@/sdk/domain/entities/user-attribute';
import { WaldeUserGroup } from '@/sdk/domain/entities/user-group';
import { WaldeUserPool } from '@/sdk/domain/entities/user-pool';

class CustomersUserPool extends WaldeUserPool {
  static readonly default = true;
  static readonly groups = {
    admin: WaldeUserGroup.group(),
    editor: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    companyName: WaldeUserAttribute.string(),
    plan: WaldeUserAttribute.string().optional(),
  };
}

class StaffUserPool extends WaldeUserPool {
  static readonly groups = {
    support: WaldeUserGroup.group(),
  };
  static readonly attributes = {
    department: WaldeUserAttribute.string(),
  };
}

declare module '@/sdk/domain/entities/user-pool' {
  interface WaldeUserPoolRegistry {
    pools: {
      customers: typeof CustomersUserPool;
      staff: typeof StaffUserPool;
    };
    default: typeof CustomersUserPool;
  }
}

function schema<T>(): { safeParse(input: unknown): { success: true; data: T } } {
  return { safeParse: (input) => ({ success: true, data: input as T }) };
}

class OmittedAuthApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  async handler(): Promise<void> {
    const u: WaldeUser<typeof CustomersUserPool> = this.user();
    const company: string = u.attributes.companyName;
    const plan: Option<string> = u.attributes.plan;
    const ok: boolean = u.inGroup('admin');
    // @ts-expect-error — support is not a group of the default CustomersUserPool
    u.inGroup('support');
    void company;
    void plan;
    void ok;
  }
}

class OptionalDefaultApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  readonly auth = WaldeAuth.optional();
  async handler(): Promise<void> {
    const maybe: Option<WaldeUser<typeof CustomersUserPool>> = this.user();
    if (maybe.isSome()) {
      const company: string = maybe.value.attributes.companyName;
      void company;
    }
  }
}

class PublicApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  readonly auth = WaldeAuth.public();
  async handler(): Promise<void> {
    // @ts-expect-error — public handler has never user
    const id = this.user().id;
    void id;
  }
}

class GroupsDefaultApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  readonly auth = WaldeAuth.groups('admin', 'editor');
  async handler(): Promise<void> {
    const company: string = this.user().attributes.companyName;
    void company;
  }
}

class AllGroupsDefaultApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  readonly auth = WaldeAuth.allGroups('admin', 'editor');
  async handler(): Promise<void> {
    const ok: boolean = this.user().inGroup('editor');
    void ok;
  }
}

class UsersDefaultApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  readonly auth = WaldeAuth.users('alice@acme.com');
  async handler(): Promise<void> {
    const id: string = this.user().id;
    void id;
  }
}

class MixedAnyOfApi extends WaldeApi<undefined, void> {
  readonly inputSchema = schema<undefined>();
  readonly auth = WaldeAuth.anyOf(
    WaldeAuth.groups('admin'),
    WaldeAuth.pool(StaffUserPool).groups('support'),
  );
  async handler(): Promise<void> {
    const user = this.user();
    if (user.isFrom(StaffUserPool)) {
      const dept: string = user.attributes.department;
      void dept;
    } else {
      const company: string = user.attributes.companyName;
      void company;
    }
  }
}

// @ts-expect-error — unknown group on default pool
WaldeAuth.groups('unknown');
// @ts-expect-error — unknown group on default pool
WaldeAuth.allGroups('admin', 'unknown');

void OmittedAuthApi;
void OptionalDefaultApi;
void PublicApi;
void GroupsDefaultApi;
void AllGroupsDefaultApi;
void UsersDefaultApi;
void MixedAnyOfApi;
`);
    expect(errors).toEqual([]);
  });
});
