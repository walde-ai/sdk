import { type ExportedPart, forEachExportedPart } from './export-json-schema';

/** The fields that lead to a part, as `order.lines`. A list, a union and a record add no name, and the schema itself has an empty place. */
function placeOf(path: readonly (string | number)[]): string {
  const names: (string | number)[] = [];
  for (let index = 0; index < path.length; index += 1) {
    if (path[index] === 'properties') {
      index += 1;
      names.push(path[index]);
    }
  }
  return names.join('.');
}

function isRecord(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function kindOfPart({ schema }: ExportedPart): unknown {
  return (schema as { readonly _zod?: { readonly def?: { readonly type?: unknown } } } | null)?._zod?.def?.type;
}

/**
 * Where a schema makes another value of the one it reads, or null when it
 * nowhere does. Each side of such a part can have an export of its own that
 * looks complete: `z.string().pipe(z.coerce.number())` is a string on the
 * input side and a number on the output side. zod builds every transform, a
 * preprocess and a codec as a pipe.
 */
export function placeOfChangedValue(schema: unknown): string | null {
  const places: string[] = [];
  forEachExportedPart(schema, 'input', (part) => {
    if (kindOfPart(part) === 'pipe') {
      places.push(placeOf(part.path));
    }
  });
  return places.length === 0 ? null : places[0];
}

/** Whether an object takes fields that it does not name, whatever they hold. */
function isOpen(document: unknown): boolean {
  const others = isRecord(document) ? document.additionalProperties : undefined;
  return isRecord(others) && Object.keys(others).length === 0;
}

/**
 * Where a schema joins an object that takes other fields with one that says
 * nothing about them, and its export no longer tells that it takes them, or
 * null when it nowhere does. zod keeps such fields. It writes both objects
 * as one, and the result says nothing about others. Where it leaves them as
 * two, nothing is lost.
 */
export function placeOfDroppedFields(schema: unknown): string | null {
  const joined: { readonly document: ExportedPart['document']; readonly sides: readonly unknown[]; readonly place: string }[] = [];
  forEachExportedPart(schema, 'input', ({ document, path }) => {
    if (Array.isArray(document.allOf)) {
      joined.push({ document, sides: document.allOf, place: placeOf(path) });
    }
  });
  // The library joins the sides once it has shown every part, so the documents are complete only now.
  const lost = joined.find(({ document, sides }) => Object.hasOwn(document, 'properties') && document.additionalProperties === undefined && sides.some(isOpen));
  return lost === undefined ? null : lost.place;
}
