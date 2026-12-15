import { UserPoolDefinitionReader } from '@/sdk/domain/entities/user-pool-definition-reader';
import type { RawCloudUserPoolDescriptor } from '@/sdk/domain/ports/out/cloud-descriptor-runner';

/**
 * Validate a user pool module and return its settings as plain data with its
 * declared `default` flag carried as `declaredDefault`. Called inside the
 * descriptor runner's child process for every file in `dev/cloud/src/user-pools`.
 */
export function readUserPoolModule(
  moduleNamespace: object,
  filePath: string,
): RawCloudUserPoolDescriptor {
  const definition = new UserPoolDefinitionReader().fromModule(moduleNamespace, filePath);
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
  });
}
