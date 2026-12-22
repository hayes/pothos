import { getHighlighter } from 'fumadocs-core/highlight';
import { ServerCodeBlock } from 'fumadocs-ui/components/codeblock.rsc';
import { Braces, ChevronRight } from 'lucide-react';
import { type ComponentProps, cache, type ReactNode } from 'react';
import { themes } from '../../lib/code-themes';
import { PlaygroundCodeBlock } from './PlaygroundCodeBlock';
import { TypeHover, TypeSignature } from './TypeHover';

const signature = cache(async (info: string) => {
  const shiki = await getHighlighter('js', { langs: ['ts'], themes: Object.values(themes) });
  const kind = info.match(/^\(([^)]+)\) /);
  const code = info.slice(kind?.[0].length ?? 0);
  const lines = shiki.codeToTokensWithThemes(code, { lang: 'ts', themes });
  const tokens = lines.flatMap((line, row) =>
    line.map(
      ({ offset, content, variants }, column) =>
        [
          offset,
          row && !column ? `\n${content}` : content,
          variants.light.color,
          variants.dark.color,
        ] as const,
    ),
  );
  return { kind: kind?.[1], tokens };
});

export async function TypeHint({
  info,
  ...props
}: {
  info: string;
  docs?: string;
  queried?: boolean;
  children: ReactNode;
}) {
  return <TypeHover {...props} {...(await signature(info))} />;
}

export async function PreComponent({
  'data-schema': schema,
  'data-type-query': query,
  'data-raw-code': code,
  ...props
}: ComponentProps<'pre'> & {
  'data-schema'?: string;
  'data-type-query'?: string;
  'data-raw-code'?: string;
}) {
  const block = <PlaygroundCodeBlock {...props} code={code} />;
  if (!schema && !query) {
    return block;
  }

  return (
    <div className="not-prose my-4 overflow-hidden rounded-xl border bg-bm-editor-bg shadow-sm [&_figure.shiki]:m-0 [&_figure.shiki]:rounded-none [&_figure.shiki]:border-0 [&_figure.shiki]:shadow-none">
      {block}
      {query && (
        <div className="twoslash-query border-t bg-bm-accent/5">
          <TypeSignature tokens={(await signature(query)).tokens} kind="Inferred type" />
        </div>
      )}
      {schema && (
        <details className="group border-t">
          <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-2.5 text-fd-muted-foreground text-xs font-medium hover:text-fd-foreground">
            <Braces size={14} />
            Generated schema
            <ChevronRight className="ml-auto group-open:rotate-90" size={14} />
          </summary>
          <ServerCodeBlock lang="graphql" code={schema} themes={themes} />
        </details>
      )}
    </div>
  );
}
