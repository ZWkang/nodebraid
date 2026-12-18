import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';

type TokenKind = 'ident' | 'string' | 'template' | 'punct' | 'other';

interface Token {
  kind: TokenKind;
  value: string;
  start: number;
  end: number;
  allowsRegexAfter?: boolean;
}

export interface RewriteResult {
  scannedFiles: number;
  rewrittenFiles: number;
}

const regexPrefixKeywords = new Set([
  'await',
  'case',
  'default',
  'delete',
  'do',
  'else',
  'export',
  'in',
  'instanceof',
  'new',
  'of',
  'return',
  'throw',
  'typeof',
  'void',
  'yield',
]);

const controlConditionKeywords = new Set(['if', 'while', 'for', 'with']);
const nonRegexPrefixPunct = new Set([')', ']', '++', '--']);

function isPropertyAccess(token: Token | undefined): boolean {
  return token?.kind === 'punct' && (token.value === '.' || token.value === '?.');
}

function isIdentStart(code: number): boolean {
  return (code >= 65 && code <= 90) || (code >= 97 && code <= 122) || code === 95 || code === 36 || code >= 128;
}

function isIdentPart(code: number): boolean {
  return isIdentStart(code) || (code >= 48 && code <= 57);
}

function canStartRegex(tokens: readonly Token[]): boolean {
  const previous = tokens.at(-1);
  if (!previous) return true;
  if (previous.allowsRegexAfter !== undefined) return previous.allowsRegexAfter;
  if (previous.kind === 'ident') {
    if (isPropertyAccess(tokens.at(-2))) return false;
    return regexPrefixKeywords.has(previous.value);
  }
  if (previous.kind === 'punct') return !nonRegexPrefixPunct.has(previous.value);
  return false;
}

function tokenize(source: string): Token[] {
  const tokens: Token[] = [];
  const templateBraceDepths: number[] = [];
  const controlParenStack: boolean[] = [];
  let braceDepth = 0;
  let i = 0;

  const scanTemplateTail = (startIndex: number, isHead: boolean) => {
    let cursor = startIndex;
    while (cursor < source.length) {
      const ch = source[cursor]!;
      if (ch === '\\') {
        cursor += 2;
        continue;
      }
      if (ch === '`') {
        cursor += 1;
        if (isHead) {
          tokens.push({
            kind: 'template',
            value: source.slice(startIndex - 1, cursor),
            start: startIndex - 1,
            end: cursor,
          });
        } else {
          tokens.push({ kind: 'other', value: '`', start: cursor - 1, end: cursor });
        }
        return cursor;
      }
      if (ch === '$' && source[cursor + 1] === '{') {
        templateBraceDepths.push(braceDepth);
        braceDepth += 1;
        tokens.push({ kind: 'punct', value: '${', start: cursor, end: cursor + 2 });
        return cursor + 2;
      }
      cursor += 1;
    }
    return cursor;
  };

  while (i < source.length) {
    const ch = source[i]!;
    const code = source.charCodeAt(i);

    if (ch === ' ' || ch === '\t' || ch === '\n' || ch === '\r' || ch === '\f' || ch === '\v') {
      i += 1;
      continue;
    }

    if (ch === '/' && source[i + 1] === '/') {
      i += 2;
      while (i < source.length && source[i] !== '\n') i += 1;
      continue;
    }

    if (ch === '/' && source[i + 1] === '*') {
      i += 2;
      while (i < source.length && !(source[i] === '*' && source[i + 1] === '/')) i += 1;
      i = Math.min(i + 2, source.length);
      continue;
    }

    if (ch === "'" || ch === '"') {
      const start = i;
      i += 1;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === '\\') {
          i += 2;
          continue;
        }
        i += 1;
        if (cur === ch) break;
      }
      tokens.push({ kind: 'string', value: source.slice(start, i), start, end: i });
      continue;
    }

    if (ch === '`') {
      i = scanTemplateTail(i + 1, true);
      continue;
    }

    if (ch === '(') {
      const prev = tokens.at(-1);
      const isControlCondition =
        prev?.kind === 'ident' && controlConditionKeywords.has(prev.value) && !isPropertyAccess(tokens.at(-2));
      controlParenStack.push(isControlCondition);
      tokens.push({ kind: 'punct', value: '(', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    if (ch === ')') {
      const allowsRegexAfter = controlParenStack.pop() ?? false;
      tokens.push({ kind: 'punct', value: ')', start: i, end: i + 1, allowsRegexAfter });
      i += 1;
      continue;
    }

    if (ch === '{') {
      braceDepth += 1;
      tokens.push({ kind: 'punct', value: '{', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    if (ch === '}') {
      if (templateBraceDepths.length > 0 && templateBraceDepths.at(-1) === braceDepth - 1) {
        templateBraceDepths.pop();
        braceDepth -= 1;
        i = scanTemplateTail(i + 1, false);
        continue;
      }
      braceDepth = Math.max(0, braceDepth - 1);
      tokens.push({ kind: 'punct', value: '}', start: i, end: i + 1 });
      i += 1;
      continue;
    }

    if (ch === '/' && canStartRegex(tokens)) {
      const start = i;
      i += 1;
      let inClass = false;
      while (i < source.length) {
        const cur = source[i]!;
        if (cur === '\\') {
          i += 2;
          continue;
        }
        if (cur === '\n' || cur === '\r') break;
        if (cur === '[') inClass = true;
        else if (cur === ']') inClass = false;
        else if (cur === '/' && !inClass) {
          i += 1;
          break;
        }
        i += 1;
      }
      while (i < source.length && isIdentPart(source.charCodeAt(i))) i += 1;
      tokens.push({ kind: 'other', value: '/', start, end: i });
      continue;
    }

    if (isIdentStart(code)) {
      const start = i;
      i += 1;
      while (i < source.length && isIdentPart(source.charCodeAt(i))) i += 1;
      tokens.push({ kind: 'ident', value: source.slice(start, i), start, end: i });
      continue;
    }

    if (
      (code >= 48 && code <= 57) ||
      (ch === '.' && i + 1 < source.length && source.charCodeAt(i + 1) >= 48 && source.charCodeAt(i + 1) <= 57)
    ) {
      const start = i;
      i += 1;
      while (i < source.length && /[0-9a-zA-Z_.]/.test(source[i]!)) {
        if ((source[i] === 'e' || source[i] === 'E') && (source[i + 1] === '+' || source[i + 1] === '-')) {
          i += 2;
          continue;
        }
        i += 1;
      }
      tokens.push({ kind: 'other', value: source.slice(start, i), start, end: i });
      continue;
    }

    const two = source.slice(i, i + 2);
    if (two === '++' || two === '--' || two === '=>' || two === '?.') {
      tokens.push({ kind: 'punct', value: two, start: i, end: i + 2 });
      i += 2;
      continue;
    }

    tokens.push({ kind: 'punct', value: ch, start: i, end: i + 1 });
    i += 1;
  }

  return tokens;
}

function skipBalancedBraces(tokens: readonly Token[], openIndex: number): number {
  let depth = 0;
  for (let i = openIndex; i < tokens.length; i++) {
    const value = tokens[i]!.value;
    if (value === '{') depth += 1;
    else if (value === '}') {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return tokens.length;
}

function skipNamespaceOrNamedImports(tokens: readonly Token[], index: number): number | undefined {
  if (tokens[index]?.kind === 'punct' && tokens[index]!.value === '*') {
    if (
      tokens[index + 1]?.kind === 'ident' &&
      tokens[index + 1]!.value === 'as' &&
      tokens[index + 2]?.kind === 'ident'
    ) {
      return index + 3;
    }
    return undefined;
  }
  if (tokens[index]?.kind === 'punct' && tokens[index]!.value === '{') {
    return skipBalancedBraces(tokens, index);
  }
  return undefined;
}

function findModuleSpecifiers(tokens: readonly Token[]): Token[] {
  const specifiers: Token[] = [];

  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i]!;
    if (token.kind !== 'ident' || isPropertyAccess(tokens[i - 1])) continue;

    if (token.value === 'import') {
      let j = i + 1;
      const next = tokens[j];
      if (!next) continue;

      if (next.kind === 'string') {
        specifiers.push(next);
        i = j;
        continue;
      }

      if (next.kind === 'punct' && next.value === '(') {
        const arg = tokens[j + 1];
        const afterArg = tokens[j + 2];
        if (
          arg &&
          (arg.kind === 'string' || arg.kind === 'template') &&
          afterArg?.kind === 'punct' &&
          (afterArg.value === ')' || afterArg.value === ',')
        ) {
          specifiers.push(arg);
          i = j + 1;
        }
        continue;
      }

      if (
        next.kind === 'ident' &&
        next.value === 'type' &&
        tokens[j + 1] &&
        !(tokens[j + 1]!.kind === 'ident' && tokens[j + 1]!.value === 'from') &&
        !(tokens[j + 1]!.kind === 'punct' && tokens[j + 1]!.value === ',')
      ) {
        j += 1;
      }

      const afterClause = skipNamespaceOrNamedImports(tokens, j);
      if (afterClause !== undefined) {
        j = afterClause;
      } else if (tokens[j]?.kind === 'ident') {
        j += 1;
        if (tokens[j]?.kind === 'punct' && tokens[j]!.value === ',') {
          const afterCommaClause = skipNamespaceOrNamedImports(tokens, j + 1);
          if (afterCommaClause === undefined) continue;
          j = afterCommaClause;
        }
      } else {
        continue;
      }

      if (tokens[j]?.kind === 'ident' && tokens[j]!.value === 'from' && tokens[j + 1]?.kind === 'string') {
        specifiers.push(tokens[j + 1]!);
        i = j + 1;
      }
      continue;
    }

    if (token.value === 'export') {
      let j = i + 1;
      if (
        tokens[j]?.kind === 'ident' &&
        tokens[j]!.value === 'type' &&
        tokens[j + 1]?.kind === 'punct' &&
        (tokens[j + 1]!.value === '*' || tokens[j + 1]!.value === '{')
      ) {
        j += 1;
      }

      if (tokens[j]?.kind === 'punct' && tokens[j]!.value === '*') {
        j += 1;
        if (
          tokens[j]?.kind === 'ident' &&
          tokens[j]!.value === 'as' &&
          (tokens[j + 1]?.kind === 'ident' || tokens[j + 1]?.kind === 'string')
        ) {
          j += 2;
        }
      } else if (tokens[j]?.kind === 'punct' && tokens[j]!.value === '{') {
        j = skipBalancedBraces(tokens, j);
      } else {
        continue;
      }

      if (tokens[j]?.kind === 'ident' && tokens[j]!.value === 'from' && tokens[j + 1]?.kind === 'string') {
        specifiers.push(tokens[j + 1]!);
        i = j + 1;
      }
    }
  }

  return specifiers;
}

function isFile(path: string): boolean {
  const stat = statSync(path, { throwIfNoEntry: false });
  return Boolean(stat?.isFile());
}

function isDirectory(path: string): boolean {
  const stat = statSync(path, { throwIfNoEntry: false });
  return Boolean(stat?.isDirectory());
}

function isRelativeSpecifier(specifier: string): boolean {
  return specifier === '.' || specifier === '..' || specifier.startsWith('./') || specifier.startsWith('../');
}

function isDirectoryOnlySpecifier(specifier: string): boolean {
  return (
    specifier === '.' ||
    specifier === '..' ||
    specifier.endsWith('/') ||
    specifier.endsWith('/.') ||
    specifier.endsWith('/..')
  );
}

const extensionCandidates: readonly { runtime: string; declaration: string }[] = [
  { runtime: '.js', declaration: '.d.ts' },
  { runtime: '.mjs', declaration: '.d.mts' },
  { runtime: '.cjs', declaration: '.d.cts' },
];

function resolveRelativeSpecifier(specifier: string, filePath: string, isDeclaration: boolean): string {
  if (!isRelativeSpecifier(specifier)) return specifier;

  const target = resolve(dirname(filePath), specifier);

  if (!isDirectoryOnlySpecifier(specifier)) {
    if (isFile(target)) return specifier;
    if (isDeclaration) {
      for (const candidate of extensionCandidates) {
        if (specifier.endsWith(candidate.runtime)) {
          const declarationTarget = `${target.slice(0, -candidate.runtime.length)}${candidate.declaration}`;
          if (isFile(declarationTarget)) return specifier;
        }
      }
    }
    for (const candidate of extensionCandidates) {
      if (isFile(`${target}${candidate.runtime}`) || (isDeclaration && isFile(`${target}${candidate.declaration}`))) {
        return `${specifier}${candidate.runtime}`;
      }
    }
  }

  if (isDirectory(target)) {
    const prefix = specifier.endsWith('/') ? specifier : `${specifier}/`;
    for (const candidate of extensionCandidates) {
      if (
        isFile(join(target, `index${candidate.runtime}`)) ||
        (isDeclaration && isFile(join(target, `index${candidate.declaration}`)))
      ) {
        return `${prefix}index${candidate.runtime}`;
      }
    }
  }

  throw new Error(`Cannot resolve relative ESM specifier "${specifier}" imported from ${filePath}`);
}

export function rewriteFileSpecifiers(source: string, filePath: string): string {
  const isDeclaration = filePath.endsWith('.d.ts') || filePath.endsWith('.d.mts');
  const tokens = tokenize(source);
  const specifiers = findModuleSpecifiers(tokens);
  if (specifiers.length === 0) return source;

  let output = '';
  let cursor = 0;
  let changed = false;

  for (const token of specifiers) {
    const quote = token.value[0]!;
    const rawSpecifier = token.value.slice(1, -1);
    const rewrittenSpecifier = resolveRelativeSpecifier(rawSpecifier, filePath, isDeclaration);
    if (rewrittenSpecifier !== rawSpecifier) {
      output += source.slice(cursor, token.start) + quote + rewrittenSpecifier + quote;
      cursor = token.end;
      changed = true;
    }
  }

  return changed ? output + source.slice(cursor) : source;
}

function collectTargetFiles(directory: string): string[] {
  const files: string[] = [];
  const entries = readdirSync(directory, { withFileTypes: true }).sort((a, b) =>
    a.name < b.name ? -1 : a.name > b.name ? 1 : 0,
  );
  for (const entry of entries) {
    const entryPath = join(directory, entry.name);
    if (entry.isDirectory()) {
      files.push(...collectTargetFiles(entryPath));
    } else if (
      entry.isFile() &&
      (entry.name.endsWith('.js') ||
        entry.name.endsWith('.mjs') ||
        entry.name.endsWith('.d.ts') ||
        entry.name.endsWith('.d.mts'))
    ) {
      files.push(entryPath);
    }
  }
  return files;
}

export function rewriteEsmSpecifiers(distDirectory: string): RewriteResult {
  const root = resolve(distDirectory);
  if (!isDirectory(root)) {
    throw new Error(`ESM rewrite target directory does not exist: ${root}`);
  }
  const files = collectTargetFiles(root);
  let rewrittenFiles = 0;
  for (const filePath of files) {
    const source = readFileSync(filePath, 'utf8');
    const rewritten = rewriteFileSpecifiers(source, filePath);
    if (rewritten !== source) {
      writeFileSync(filePath, rewritten, 'utf8');
      rewrittenFiles += 1;
    }
  }
  return { scannedFiles: files.length, rewrittenFiles };
}

if (import.meta.main) {
  const targets = process.argv.slice(2);
  if (targets.length === 0) {
    throw new Error('Usage: rewrite-esm-specifiers.ts <dist-dir> [...dist-dirs]');
  }
  for (const target of targets) {
    rewriteEsmSpecifiers(target);
  }
}
