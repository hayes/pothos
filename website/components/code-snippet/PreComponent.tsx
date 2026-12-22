import { getHighlighter } from 'fumadocs-core/highlight';
import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';
import { ChevronRight } from 'lucide-react';
import { type ComponentProps, cache } from 'react';
import { themes } from '../../lib/code-themes';
import { GraphQLIcon } from '../icons/GraphQLIcon';
import { PlaygroundCodeBlock } from './PlaygroundCodeBlock';
import { type TypeHintProps, TypeHover, TypeSignature } from './TypeHover';

const signature = cache(async (info: string) => {
  const shiki = await getHighlighter('js', { langs: ['ts'], themes: Object.values(themes) });
  const kind = info.match(/^\(([^)]+)\) /);
  const code = info.slice(kind?.[0].length ?? 0);
  const parts = shiki.codeToTokensWithThemes(code, { lang: 'ts', themes }).flat();
  const tokens = parts.map(
    ({ offset, variants }, index) =>
      [
        offset,
        code.slice(offset, parts[index + 1]?.offset),
        variants.light.color,
        variants.dark.color,
      ] as const,
  );
  return { kind: kind?.[1], tokens };
});

export async function TypeHint({ info, ...props }: TypeHintProps & { info: string }) {
  return <TypeHover {...props} {...(await signature(info))} />;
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
    'data-schema'?: string;
    'data-type-query'?: string;
  };

  const {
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

  const block = (
    <PlaygroundCodeBlock
      {...blockProps}
      playground={hasPlayground}
      exampleId={exampleId}
      query={query}
      code={rawCode}
    />
  );
  if (!schema && !typeQuery) {
    return block;
  }

  return (
    <div className="not-prose my-4 overflow-hidden rounded-xl border bg-bm-editor-bg shadow-sm [&_figure.shiki]:m-0 [&_figure.shiki]:rounded-none [&_figure.shiki]:border-0 [&_figure.shiki]:shadow-none">
      {block}
      {typeQuery && (
        <div className="twoslash-query border-t bg-bm-accent/5">
          <TypeSignature tokens={(await signature(typeQuery)).tokens} kind="Inferred type" />
        </div>
      )}
      {schema && (
        <details className="group border-t">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-fd-muted-foreground text-xs font-medium hover:text-fd-foreground">
            <GraphQLIcon />
            Generated schema
            <ChevronRight className="ml-auto group-open:rotate-90" size={14} />
          </summary>
          <ServerCodeBlock lang="graphql" code={schema} themes={themes} />
        </details>
      )}
    </div>
  );
}
