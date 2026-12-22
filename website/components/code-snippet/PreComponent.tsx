import { getHighlighter } from 'fumadocs-core/highlight';
import type { ComponentProps } from 'react';
import { themes } from '../../lib/code-themes';
import type { RawTypeHint } from '../../lib/docs-twoslash';
import { PlaygroundCodeBlock } from './PlaygroundCodeBlock';
import {
  type ColorPalette,
  GeneratedSchema,
  type HintEntry,
  type TokenRun,
  TypeHintBoundary,
  TypeSignature,
} from './TypeHover';

const defaultLight = themes.light.colors['editor.foreground']?.toLowerCase();
const defaultDark = themes.dark.colors['editor.foreground']?.toLowerCase();
const palette: [light?: string, dark?: string][] = [[defaultLight, defaultDark]];
const pairIndex = new Map<string, number>([[`${defaultLight ?? ''}\0${defaultDark ?? ''}`, 0]]);

let highlighterPromise: ReturnType<typeof getHighlighter> | undefined;
const signatureCache = new Map<string, readonly [tokens: readonly TokenRun[], kind?: string]>();
const hintCache = new Map<string, HintEntry>();
const schemaCache = new Map<string, readonly (readonly TokenRun[])[]>();

function getCodeHighlighter() {
  highlighterPromise ??= getHighlighter('js', {
    langs: ['ts', 'graphql'],
    themes: Object.values(themes),
  });
  return highlighterPromise;
}

function internColorPair(light?: string, dark?: string) {
  const l = light?.toLowerCase() ?? defaultLight;
  const d = dark?.toLowerCase() ?? defaultDark;
  const key = `${l ?? ''}\0${d ?? ''}`;
  let index = pairIndex.get(key);
  if (index === undefined) {
    index = palette.length;
    palette.push([l, d]);
    pairIndex.set(key, index);
  }
  return index;
}

function packRuns(
  parts: readonly {
    content: string;
    variants: Record<string, { color?: string; fontStyle?: number }>;
  }[],
): TokenRun[] {
  const runs: TokenRun[] = [];
  for (const part of parts) {
    if (!part.content) {
      continue;
    }
    const prev = runs[runs.length - 1];
    if (!/\S/.test(part.content) && prev !== undefined) {
      runs[runs.length - 1] =
        typeof prev === 'string'
          ? prev + part.content
          : prev[2]
            ? [prev[0] + part.content, prev[1], 1]
            : [prev[0] + part.content, prev[1]];
      continue;
    }
    const color = internColorPair(part.variants.light?.color, part.variants.dark?.color);
    const italic: 1 | undefined = (part.variants.light?.fontStyle ?? 0) & 1 ? 1 : undefined;
    if (color === 0 && !italic) {
      if (typeof prev === 'string') {
        runs[runs.length - 1] = prev + part.content;
      } else {
        runs.push(part.content);
      }
    } else if (Array.isArray(prev) && prev[1] === color && prev[2] === italic) {
      runs[runs.length - 1] = italic
        ? [prev[0] + part.content, color, 1]
        : [prev[0] + part.content, color];
    } else {
      runs.push(italic ? [part.content, color, 1] : [part.content, color]);
    }
  }
  return runs;
}

async function highlightSignature(
  info: string,
): Promise<readonly [tokens: readonly TokenRun[], kind?: string]> {
  const cached = signatureCache.get(info);
  if (cached) {
    return cached;
  }
  const shiki = await getCodeHighlighter();
  const kind = info.match(/^\(([^)]+)\) /);
  const code = info.slice(kind?.[0].length ?? 0);
  const parts = shiki.codeToTokensWithThemes(code, { lang: 'ts', themes }).flat();
  const slices = parts.map(({ offset, variants }, index) => ({
    content: code.slice(offset, parts[index + 1]?.offset),
    variants,
  }));
  const entry = kind ? ([packRuns(slices), kind[1]] as const) : ([packRuns(slices)] as const);
  signatureCache.set(info, entry);
  return entry;
}

async function resolveHint(raw: RawTypeHint): Promise<HintEntry> {
  const key = raw.docs ? `${raw.info}\0${raw.docs}` : raw.info;
  const cached = hintCache.get(key);
  if (cached) {
    return cached;
  }
  const [tokens, kind] = await highlightSignature(raw.info);
  const entry: HintEntry = raw.docs ? [tokens, kind, raw.docs] : kind ? [tokens, kind] : [tokens];
  hintCache.set(key, entry);
  return entry;
}

async function highlightSchema(sdl: string): Promise<readonly (readonly TokenRun[])[]> {
  const cached = schemaCache.get(sdl);
  if (cached) {
    return cached;
  }
  const shiki = await getCodeHighlighter();
  const lines = shiki
    .codeToTokensWithThemes(sdl.trimEnd(), { lang: 'graphql', themes })
    .map((line) => packRuns(line));
  schemaCache.set(sdl, lines);
  return lines;
}

/**
 * Universal base64 decoder. Uses `atob` in the browser (which works
 * without a Node-style `Buffer` polyfill) and `Buffer` on the server.
 * Inline + tiny so it inlines into the bundle on tree-shake.
 */
function decodeBase64(s: string): string {
  if (typeof window !== 'undefined') {
    // Browser path — `atob` returns a binary string; round-trip through
    // a UTF-8 decoder so multi-byte characters survive.
    const binary = atob(s);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      bytes[i] = binary.charCodeAt(i);
    }
    return new TextDecoder('utf-8').decode(bytes);
  }
  return Buffer.from(s, 'base64').toString('utf8');
}

/**
 * Custom pre component that handles playground meta attributes.
 * This component is used in MDX to support interactive playground code blocks.
 */
export async function PreComponent(props: ComponentProps<'pre'>) {
  // Extract custom data attributes added by our Shiki transformer
  const propsWithData = props as ComponentProps<'pre'> & {
    'data-playground'?: string;
    'data-example'?: string;
    'data-query'?: string;
    'data-op'?: string;
    'data-raw-code'?: string;
    'data-hints'?: string;
    'data-schema'?: string;
    'data-type-query'?: string;
  };

  const {
    'data-hints': rawHints,
    'data-schema': schema,
    'data-type-query': typeQuery,
    'data-raw-code': encodedCode,
    ...blockProps
  } = propsWithData;
  const hasPlayground = propsWithData['data-playground'] === 'true';
  const exampleId = propsWithData['data-example'];
  const query = propsWithData['data-query'];

  // Decode the raw code if available
  let rawCode: string | undefined;
  if (encodedCode) {
    try {
      rawCode = decodeBase64(encodedCode);
    } catch (err) {
      console.error('Failed to decode raw code:', err);
    }
  }

  const hints = rawHints
    ? await Promise.all((JSON.parse(rawHints) as RawTypeHint[]).map(resolveHint))
    : undefined;
  const [querySignature, schemaLines] = await Promise.all([
    typeQuery ? highlightSignature(typeQuery) : undefined,
    schema ? highlightSchema(schema) : undefined,
  ]);
  const colorPalette: ColorPalette = palette.slice();

  const codeBlock = (
    <PlaygroundCodeBlock
      {...blockProps}
      playground={hasPlayground}
      exampleId={exampleId}
      query={query}
      code={rawCode}
    />
  );
  const block = hints?.length ? (
    <TypeHintBoundary hints={hints} palette={colorPalette}>
      {codeBlock}
    </TypeHintBoundary>
  ) : (
    codeBlock
  );
  if (!schemaLines && !querySignature) {
    return block;
  }

  return (
    <div className="not-prose my-4 overflow-hidden rounded-xl border bg-bm-editor-bg shadow-sm [&_figure.shiki]:m-0 [&_figure.shiki]:rounded-none [&_figure.shiki]:border-0 [&_figure.shiki]:shadow-none">
      {block}
      {querySignature && (
        <div className="twoslash-query border-t bg-bm-accent/5">
          <TypeSignature tokens={querySignature[0]} kind="Inferred type" palette={colorPalette} />
        </div>
      )}
      {schemaLines && <GeneratedSchema lines={schemaLines} palette={colorPalette} />}
    </div>
  );
}
