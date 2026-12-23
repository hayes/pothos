import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createTwoslasher, type TwoslashReturn } from 'twoslash';
import ts from 'typescript';
import type { PlaygroundExample } from '../scripts/build-playground-examples';
import { playgroundCompilerOptions } from '../scripts/playground-tsconfig.mjs';
import { findSnippetLine } from './playground/snippet';

const websiteRoot = fileURLToPath(new URL('..', import.meta.url));
const parsedConfig = ts.convertCompilerOptionsFromJson(
  playgroundCompilerOptions(websiteRoot),
  websiteRoot,
);
if (parsedConfig.errors.length) {
  throw new Error(
    parsedConfig.errors
      .map((error) => ts.flattenDiagnosticMessageText(error.messageText, '\n'))
      .join('\n'),
  );
}

const twoslash = createTwoslasher({
  vfsRoot: websiteRoot,
  compilerOptions: parsedConfig.options,
  handbookOptions: { keepNotations: true },
});

interface LoadedBundle {
  source: string;
  extraFiles: Record<string, string>;
  lines: string[];
  lineStarts: number[];
  sdl?: string;
  hovers?: TwoslashReturn['hovers'];
}

const bundleCache = new Map<string, LoadedBundle>();

function loadBundle(id: string): LoadedBundle {
  let loaded = bundleCache.get(id);
  if (!loaded) {
    const example: PlaygroundExample = JSON.parse(
      readFileSync(new URL(`../public/playground-examples/${id}.json`, import.meta.url), 'utf8'),
    );
    const source = example.files
      .filter((file) => file.filename.endsWith('.ts'))
      .map((file) => `// @filename: ${file.filename}\n${file.content}`)
      .join('\n');
    const extraFiles = Object.fromEntries(
      example.files
        .filter((file) => file.filename.endsWith('.json'))
        .map((file) => [file.filename, file.content]),
    );
    const lines = source.split('\n');
    const lineStarts: number[] = [];
    let cursor = 0;
    for (const line of lines) {
      lineStarts.push(cursor);
      cursor += line.length + 1;
    }
    loaded = { source, extraFiles, lines, lineStarts, sdl: example.sdl };
    bundleCache.set(id, loaded);
  }
  return loaded;
}

export interface RawTypeHint {
  info: string;
  docs?: string;
}

export function matchesExample(code: string, id: string): boolean {
  const { source } = loadBundle(id);
  for (const match of code.matchAll(/[^\n]+(?:\n[^\n]+)*/g)) {
    if (findSnippetLine(source, match[0]) >= 0) {
      return true;
    }
  }
  return false;
}

export function inspectSnippet(
  code: string,
  id: string,
  options?: { typeQuery?: string | null; includeSchema?: boolean },
) {
  const { typeQuery, includeSchema = false } = options ?? {};
  const bundle = loadBundle(id);
  const { source, extraFiles, lines, lineStarts, sdl } = bundle;

  const matchedParagraphs: { first: number; offset: number; excerpt: string[] }[] = [];
  for (const match of code.matchAll(/[^\n]+(?:\n[^\n]+)*/g)) {
    const first = findSnippetLine(source, match[0]);
    if (first < 0) {
      continue;
    }
    const offset = code.slice(0, match.index).split('\n').length - 1;
    matchedParagraphs.push({ first, offset, excerpt: match[0].split('\n') });
  }

  let queryPos: number | undefined;
  if (typeQuery) {
    for (const { first, excerpt } of matchedParagraphs) {
      const start = lineStarts[first];
      const endLine = first + excerpt.length;
      const end = endLine < lines.length ? lineStarts[endLine] - 1 : source.length;
      const relative = source.slice(start, end).indexOf(typeQuery);
      if (relative >= 0) {
        queryPos = start + relative;
        break;
      }
    }
    if (queryPos === undefined) {
      throw new Error(`typeQuery "${typeQuery}" not found in matched excerpt for example "${id}"`);
    }
  }

  bundle.hovers ??= twoslash(source, 'ts', { extraFiles }).hovers;
  const hovers = bundle.hovers;
  const query =
    queryPos !== undefined
      ? hovers.find((hover) => queryPos >= hover.start && queryPos < hover.start + hover.length)
      : undefined;

  if (typeQuery && !query) {
    throw new Error(
      `typeQuery "${typeQuery}" did not resolve a TypeScript symbol in example "${id}"`,
    );
  }

  const decorations = [];
  const hints: RawTypeHint[] = [];
  const hintIndex = new Map<string, number>();

  for (const { first, offset, excerpt } of matchedParagraphs) {
    for (const hover of hovers) {
      const row = hover.line - first;
      if (
        row < 0 ||
        row >= excerpt.length ||
        hover.text === 'any' ||
        hover.text.endsWith(': any')
      ) {
        continue;
      }
      const line = offset + row;
      const character =
        hover.character - lines[hover.line].search(/\S/) + excerpt[row].search(/\S/);
      const hintKey = `${hover.text}\0${hover.docs ?? ''}`;
      let idx = hintIndex.get(hintKey);
      if (idx === undefined) {
        idx = hints.length;
        hintIndex.set(hintKey, idx);
        hints.push(hover.docs ? { info: hover.text, docs: hover.docs } : { info: hover.text });
      }
      const isQueried = query !== undefined && hover.start === query.start;
      decorations.push({
        start: { line, character },
        end: { line, character: character + hover.length },
        tagName: 'span',
        alwaysWrap: true,
        properties: {
          className: 'twoslash-hover',
          'data-h': String(idx),
          ...(isQueried ? { 'data-query': '', tabIndex: 0, role: 'button' } : {}),
        },
      });
    }
  }
  return {
    decorations,
    hints,
    sdl: includeSchema && matchedParagraphs.length > 0 ? sdl : undefined,
    query: query?.text,
  };
}
