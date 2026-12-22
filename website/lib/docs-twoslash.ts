import { readFileSync } from 'node:fs';
import { createTwoslasher, type TwoslashReturn } from 'twoslash';
import type { PlaygroundExample } from '../scripts/build-playground-examples';
import { findSnippetLine } from './playground/snippet';

const twoslash = createTwoslasher({ handbookOptions: { noErrors: true, keepNotations: true } });
const cache = new Map<string, Pick<TwoslashReturn, 'hovers' | 'queries'>>();

export function inspectSnippet(code: string, id?: string | null, typeQuery?: string | null) {
  const example: PlaygroundExample | undefined = id
    ? JSON.parse(readFileSync(`public/playground-examples/${id}.json`, 'utf8'))
    : undefined;
  const source = example
    ? example.files
        .filter((file) => file.filename.endsWith('.ts'))
        .map((file) => `// @filename: ${file.filename}\n${file.content}`)
        .join('\n')
    : code;
  const key = `${typeQuery ?? ''}\n${source}`;
  let result = cache.get(key);
  if (!result) {
    const { hovers, queries } = twoslash(source, 'ts', {
      positionQueries: typeQuery ? [source.indexOf(typeQuery)] : [],
    });
    result = { hovers, queries };
    cache.set(key, result);
  }
  const {
    hovers,
    queries: [query],
  } = result;

  const lines = source.split('\n');
  const decorations = [];
  for (const match of code.matchAll(/[^\n]+(?:\n[^\n]+)*/g)) {
    const first = findSnippetLine(source, match[0]);
    if (first < 0) {
      continue;
    }
    const offset = code.slice(0, match.index).split('\n').length - 1;
    const excerpt = match[0].split('\n');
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
      decorations.push({
        start: { line, character },
        end: { line, character: character + hover.length },
        tagName: 'TypeHint',
        alwaysWrap: true,
        properties: { info: hover.text, docs: hover.docs, queried: hover.start === query?.start },
      });
    }
  }
  return { decorations, sdl: example?.sdl, query: query?.text };
}
