import { cloudFileError } from './cloud-class-file';
import type { WaldeNoteRecipient, WaldePlatformTool } from './inbox';
import type { JsonSchemaDocument } from './json-schema/export-json-schema';
import { type JsonSchemaPart, branchesOf, objectShapeOfDocument, shapeOf } from './json-schema/json-schema-part';

const EMAIL = /^[^\s@]+@[^\s@]+$/;

/** Who receives the notes of a list of tools. A class of a project without types can hold anything there. */
export function readNoteRecipient({ to }: WaldePlatformTool, { filePath, owner }: { readonly filePath: string; readonly owner: string }): WaldeNoteRecipient {
  const { kind, email, field } = (typeof to === 'object' && to !== null ? to : {}) as Readonly<Record<string, unknown>>;
  switch (kind) {
    case 'root':
    case 'all':
      return Object.freeze({ kind });
    case 'email':
      if (typeof email !== 'string' || !EMAIL.test(email)) {
        throw cloudFileError(filePath, `${JSON.stringify(email) ?? 'nothing'} is not an email address.`);
      }
      return Object.freeze({ kind, email });
    case 'input':
      if (typeof field === 'string' && field !== '') {
        return Object.freeze({ kind, field });
      }
  }
  throw cloudFileError(filePath, `the note in "tools" of ${owner} names nobody. Write WaldeInbox.note({ to: WaldeUser.root() }), or another way to name a user.`);
}

/** Refuses a note for a field of the step's input that is not there, may be missing, or cannot name a user. */
export function assertNoteField(recipient: WaldeNoteRecipient, step: { readonly name: string; readonly filePath: string; readonly inputJsonSchema: JsonSchemaDocument }): void {
  if (recipient.kind !== 'input') {
    return;
  }
  const { field } = recipient;
  const { filePath, inputJsonSchema, name } = step;
  const input = objectShapeOfDocument(inputJsonSchema);
  const part = input?.fields.get(field);
  if (input === null || part === undefined) {
    const able = [...(input?.fields ?? [])].filter(([candidate, schema]) => input?.required.has(candidate) && canNameUser(schema)).map(([candidate]) => candidate);
    const hint = able.length === 0 ? 'No field of it can name a user.' : `The fields that can name a user are: ${able.join(', ')}.`;
    throw cloudFileError(filePath, `WaldeUser.fromInput(${JSON.stringify(field)}) names no field of the input of step "${name}". ${hint}`);
  }
  if (!input.required.has(field) || !canNameUser(part)) {
    throw cloudFileError(filePath, `the input field "${field}" of step "${name}" must be a required text, or a required object { scope: 'walde', userId }.`);
  }
}

/** Whether every value of a field is a text, or the object that names a Walde user by its id. */
function canNameUser(part: JsonSchemaPart): boolean {
  return branchesOf(part).every((branch) => {
    const shape = shapeOf(branch);
    switch (shape.kind) {
      case 'string':
        return true;
      case 'values':
        return shape.values.every((value) => typeof value === 'string');
      case 'object': {
        const [scope, userId] = ['scope', 'userId'].map((member) => (shape.required.has(member) ? shape.fields.get(member) : undefined));
        return scope !== undefined && userId !== undefined && isWaldeScope(scope) && isText(userId);
      }
      default:
        return false;
    }
  });
}

function isWaldeScope(part: JsonSchemaPart): boolean {
  const shape = shapeOf(part);
  return shape.kind === 'values' && shape.values.length === 1 && shape.values[0] === 'walde';
}

function isText(part: JsonSchemaPart): boolean {
  return shapeOf(part).kind === 'string';
}
