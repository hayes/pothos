import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';
import { Braces, ChevronRight } from 'lucide-react';
import type { ComponentProps } from 'react';
import cuttingLight from '../../lib/playground/themes/cutting-light.json';
import forestDark from '../../lib/playground/themes/forest-dark.json';
import { PlaygroundCodeBlock } from './PlaygroundCodeBlock';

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
export function PreComponent(props: ComponentProps<'pre'>) {
  // Extract custom data attributes added by our Shiki transformer
  const propsWithData = props as ComponentProps<'pre'> & {
    'data-playground'?: string;
    'data-example'?: string;
    'data-query'?: string;
    'data-op'?: string;
    'data-raw-code'?: string;
    'data-schema'?: string;
  };

  const hasPlayground = propsWithData['data-playground'] === 'true';
  const exampleId = propsWithData['data-example'];
  const query = propsWithData['data-query'];

  // Decode the raw code if available
  let rawCode: string | undefined;
  if (propsWithData['data-raw-code']) {
    try {
      rawCode = decodeBase64(propsWithData['data-raw-code']);
    } catch (err) {
      console.error('Failed to decode raw code:', err);
    }
  }

  const { 'data-schema': schema, ...blockProps } = propsWithData;
  const block = (
    <PlaygroundCodeBlock
      {...blockProps}
      playground={hasPlayground}
      exampleId={exampleId}
      query={query}
      code={rawCode}
    />
  );
  if (!schema) {
    return block;
  }

  return (
    <div className="not-prose my-4 overflow-hidden rounded-xl border bg-[var(--bm-editor-bg)] shadow-sm [&_figure.shiki]:m-0 [&_figure.shiki]:rounded-none [&_figure.shiki]:border-0 [&_figure.shiki]:shadow-none">
      {block}
      <details className="group border-t">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-fd-muted-foreground text-xs font-medium hover:text-fd-foreground">
          <Braces size={14} />
          Generated schema
          <ChevronRight className="ml-auto group-open:rotate-90" size={14} />
        </summary>
        <ServerCodeBlock
          lang="graphql"
          code={schema}
          themes={{
            light: { ...cuttingLight, type: 'light', semanticTokenColors: undefined },
            dark: { ...forestDark, type: 'dark', semanticTokenColors: undefined },
          }}
        />
      </details>
    </div>
  );
}
