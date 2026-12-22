import { parseCodeBlockAttributes } from 'fumadocs-core/mdx-plugins/codeblock-utils';
import { defineConfig, defineDocs } from 'fumadocs-mdx/config';
import { themes } from './lib/code-themes';
import { inspectSnippet } from './lib/docs-twoslash';
import { remarkMultiRegion } from './lib/remark-multi-region';

export const { docs, meta } = defineDocs({
  dir: 'content/docs',
  docs: {
    postprocess: {
      includeProcessedMarkdown: true,
    },
  },
});

export default defineConfig({
  mdxOptions: {
    // Function form so remarkMultiRegion is prepended ahead of the WHOLE
    // fumadocs preset — critically before `remarkCodeTab`, which merges
    // consecutive `tab=` code fences. `remarkMultiRegion` must have already
    // turned `<includeregions>` elements into `code` nodes by the time
    // `remarkCodeTab` runs, or the object-types variant tabs won't merge.
    // `v` is the resolved preset plugin list (it still includes remarkNpm),
    // so npm code blocks keep working without an explicit entry here.
    // `v` is contextually typed as fumadocs' Pluggable[] by the
    // ResolvePlugins function-form signature. remarkMultiRegion is a
    // standard remark plugin factory (returns an mdast transformer), typed
    // against local mdast shapes in its own module to stay dependency-free
    // (the `unified` types are not resolvable from the project root), so
    // bridge it to Pluggable via `v`'s element type at this one boundary.
    remarkPlugins: (v) => [remarkMultiRegion as unknown as (typeof v)[number], ...v],
    rehypeCodeOptions: {
      themes,
      transformers: [
        {
          name: 'pothos-examples',
          preprocess(code, options) {
            const { meta, lang } = options;
            if (!meta) {
              return;
            }
            const { attributes } = parseCodeBlockAttributes(meta.__raw ?? '');
            const { example, op, query, typeQuery } = attributes;
            if ('playground' in attributes) {
              meta['data-playground'] = 'true';
              meta['data-raw-code'] = code;
              meta['data-example'] = example;
              meta['data-op'] = op;
              meta['data-query'] = query;
            }

            if (
              (lang === 'ts' || lang === 'typescript') &&
              (example || code.includes('@pothos/core'))
            ) {
              const result = inspectSnippet(code, example, typeQuery);
              options.decorations = result.decorations;
              meta['data-schema'] = result.sdl;
              meta['data-type-query'] = result.query;
              if (result.sdl || result.query) {
                meta.title ??= 'TypeScript';
              }
            }
          },
        },
      ],
    },
  },
});
