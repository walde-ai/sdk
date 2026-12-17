import { WaldeConfigurationError } from '@/sdk/domain/errors';
import type { UserPoolDefinition } from '@/sdk/domain/entities/user-pool-definition';
import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import type { RawCloudUserPoolDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * A pool definition as plain data, with its declared `default` flag carried
 * as `declaredDefault`.
 */
export function userPoolDescriptorOf(definition: UserPoolDefinition): RawCloudUserPoolDescriptor {
  return Object.freeze({
    name: definition.name,
    declaredDefault: definition.default,
    selfSignUp: definition.selfSignUp,
    groups: Object.freeze(definition.groups.map((group) => Object.freeze({ ...group }))),
    attributes: Object.freeze(
      definition.attributes.map((attribute) =>
        Object.freeze({
          name: attribute.name,
          type: attribute.type,
          required: attribute.required,
        }),
      ),
    ),
    passwordPolicy: Object.freeze({ ...definition.passwordPolicy }),
    mfa: definition.mfa,
    terminationProtection: definition.terminationProtection,
    identityProviders: Object.freeze(definition.identityProviders.map((provider) => Object.freeze({ ...provider }))),
    oauthCallbackPath: definition.oauthCallbackPath,
  });
}

/**
 * Validate a user pool module and return its settings as plain data with its
 * declared `default` flag carried as `declaredDefault`. Called inside the
 * descriptor runner's child process for every file in `dev/cloud/src/user-pools`.
 */
export function readUserPoolModule(
  moduleNamespace: object,
  filePath: string,
): RawCloudUserPoolDescriptor {
  return userPoolDescriptorOf(new UserPoolDefinitionReader().fromModule(moduleNamespace, filePath));
}

/**
 * Validate a pool class a preset contributes. The pool is named from its
 * class, and a broken rule is refused naming the preset file.
 */
export function readPresetUserPool(poolClass: unknown, presetFilePath: string): UserPoolDefinition {
  try {
    return new UserPoolDefinitionReader().fromClass(poolClass);
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    throw new WaldeConfigurationError(`Preset file "${presetFilePath}": ${message}`, { filePath: presetFilePath });
  }
}
