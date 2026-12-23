import type * as Subgraph from '@apollo/subgraph';
import type * as Core from '@pothos/core';
import { vi } from 'vitest';

export const subgraphVersions = ['@apollo/subgraph', 'apollo-subgraph-2.13'];

export async function loadWithSubgraph(subgraph: string): Promise<{
  SchemaBuilder: typeof Core.default;
  printSubgraphSchema: typeof Subgraph.printSubgraphSchema;
}> {
  vi.resetModules();
  vi.doMock('@apollo/subgraph', () => vi.importActual(subgraph));
  vi.doMock('@apollo/subgraph/dist/types.js', () => vi.importActual(`${subgraph}/dist/types.js`));
  // Loaded after the reset, so the plugin registers itself on the same builder class
  const { default: SchemaBuilder } = await import('@pothos/core');
  await import('@pothos/plugin-directives');
  await import('../src');
  const { printSubgraphSchema } = await import('@apollo/subgraph');
  return { SchemaBuilder, printSubgraphSchema };
}

export function unmockSubgraph() {
  vi.doUnmock('@apollo/subgraph');
  vi.doUnmock('@apollo/subgraph/dist/types.js');
}
