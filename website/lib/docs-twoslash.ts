import { readFileSync } from 'node:fs';
import { createTwoslasher, type TwoslashReturn } from 'twoslash';
import { findSnippetLine } from './playground/snippet';

const twoslash = createTwoslasher({ handbookOptions: { noErrors: true, keepNotations: true } });
const cache = new Map<string, TwoslashReturn['hovers']>();

interface Example {
  files: { filename: string; content: string }[];
  sdl?: string;
}

export function inspectSnippet(code: string, id?: string) {
  const example: Example | undefined = id
    ? JSON.parse(readFileSync(`public/playground-examples/${id}.json`, 'utf8'))
    : undefined;
  const source = example
    ? example.files
        .filter((file) => file.filename.endsWith('.ts'))
        .map((file) => `// @filename: ${file.filename}\n${file.content}`)
        .join('\n')
    : code;
  let hovers = cache.get(source);
  if (!hovers) {
    hovers = twoslash(source).hovers;
    cache.set(source, hovers);
  }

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
        tagName: 'TypeHover',
        alwaysWrap: true,
        properties: { info: hover.text },
      });
    }
  }
  return { decorations, sdl: example?.sdl };
}
