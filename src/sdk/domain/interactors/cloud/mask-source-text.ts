/** The source of a file in two forms of its own length, so an offset names the same character in both. */
export interface MaskedSourceText {
  /** The source with every comment replaced by spaces; line breaks stay. */
  readonly withoutComments: string;
  /** The same, with the text of every string, template and regular expression replaced by spaces too. */
  readonly codeOnly: string;
}

/** The words after which a `/` starts a regular expression and not a division. */
const REGEX_PRECEDING_WORDS = new Set(['return', 'typeof', 'case', 'in', 'of', 'delete', 'void', 'throw', 'new', 'else', 'do', 'await', 'yield']);

/**
 * Separates the code of a TypeScript file from its comments and literals, so
 * a text scan matches neither. It reads characters, not syntax: the one place
 * where that needs a guess is a `/`, which starts a regular expression unless
 * the code before it can end a value.
 */
export function maskSourceText(source: string): MaskedSourceText {
  const withoutComments = [...source.split('')];
  const codeOnly = [...withoutComments];
  /** The depth of `{` inside each open `${`; an entry per template the position is nested in. */
  const templateDepths: number[] = [];
  let index = 0;

  const blank = (target: string[], from: number, to: number): void => {
    for (let at = from; at < to; at += 1) {
      if (target[at] !== '\n' && target[at] !== '\r') {
        target[at] = ' ';
      }
    }
  };

  const startsRegex = (at: number): boolean => {
    let before = at - 1;
    while (before >= 0 && /\s/.test(codeOnly[before])) {
      before -= 1;
    }
    if (before < 0) {
      return true;
    }
    if (/[\w$]/.test(codeOnly[before])) {
      let start = before;
      while (start > 0 && /[\w$]/.test(codeOnly[start - 1])) {
        start -= 1;
      }
      return REGEX_PRECEDING_WORDS.has(codeOnly.slice(start, before + 1).join(''));
    }
    return !/[)\]}'"`]/.test(codeOnly[before]);
  };

  /** Reads template text from `from`, up to its closing backtick or the next `${`. */
  const readTemplateText = (from: number): number => {
    let at = from;
    while (at < source.length) {
      if (source[at] === '\\') {
        at += 2;
      } else if (source[at] === '`') {
        blank(codeOnly, from, at);
        return at + 1;
      } else if (source[at] === '$' && source[at + 1] === '{') {
        blank(codeOnly, from, at);
        templateDepths.push(0);
        return at + 2;
      } else {
        at += 1;
      }
    }
    blank(codeOnly, from, source.length);
    return source.length;
  };

  while (index < source.length) {
    const character = source[index];
    const next = source[index + 1];
    if (character === '/' && next === '/') {
      const lineEnd = source.indexOf('\n', index);
      const end = lineEnd === -1 ? source.length : lineEnd;
      blank(withoutComments, index, end);
      blank(codeOnly, index, end);
      index = end;
    } else if (character === '/' && next === '*') {
      const close = source.indexOf('*/', index + 2);
      const end = close === -1 ? source.length : close + 2;
      blank(withoutComments, index, end);
      blank(codeOnly, index, end);
      index = end;
    } else if (character === "'" || character === '"') {
      let end = index + 1;
      while (end < source.length && source[end] !== character && source[end] !== '\n') {
        end += source[end] === '\\' ? 2 : 1;
      }
      blank(codeOnly, index + 1, Math.min(end, source.length));
      index = end + 1;
    } else if (character === '`') {
      index = readTemplateText(index + 1);
    } else if (character === '/' && startsRegex(index)) {
      let end = index + 1;
      let inClass = false;
      while (end < source.length && source[end] !== '\n' && (inClass || source[end] !== '/')) {
        if (source[end] === '[') {
          inClass = true;
        } else if (source[end] === ']') {
          inClass = false;
        }
        end += source[end] === '\\' ? 2 : 1;
      }
      blank(codeOnly, index + 1, Math.min(end, source.length));
      index = end + 1;
    } else if (templateDepths.length > 0 && character === '{') {
      templateDepths[templateDepths.length - 1] += 1;
      index += 1;
    } else if (templateDepths.length > 0 && character === '}') {
      const depth = templateDepths[templateDepths.length - 1];
      if (depth === 0) {
        templateDepths.pop();
        index = readTemplateText(index + 1);
      } else {
        templateDepths[templateDepths.length - 1] = depth - 1;
        index += 1;
      }
    } else {
      index += 1;
    }
  }

  return { withoutComments: withoutComments.join(''), codeOnly: codeOnly.join('') };
}
