import type { SchemaTypes } from '@pothos/core';
import type { GraphQLResolveInfo } from 'graphql';
import type { KeyDirective, Selection } from './types.js';

type DirectiveList = { name: string; args?: object }[];
export type DirectiveOption = DirectiveList | Record<string, object>;

export function keyDirective(key: KeyDirective<object> | KeyDirective<object>[]): {
  name: string;
  args?: object;
}[] {
  if (Array.isArray(key)) {
    return key.map(({ selection, resolvable }) => ({
      name: 'key',
      args: { fields: selection, ...(resolvable === undefined ? {} : { resolvable }) },
    }));
  }

  return [
    {
      name: 'key',
      args: {
        fields: key.selection,
        ...(key.resolvable === undefined ? {} : { resolvable: key.resolvable }),
      },
    },
  ];
}

export function usesDirectivesByName<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
) {
  return !!builder.options.directives?.useGraphQLToolsUnorderedDirectives;
}

// Returns the format selected by `useGraphQLToolsUnorderedDirectives`
export function mergeDirectives<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
  existing: DirectiveOption | undefined,
  add: DirectiveList,
): DirectiveList | Record<string, object[]> {
  const existingList = Array.isArray(existing)
    ? existing
    : Object.entries(existing ?? {}).flatMap(([name, args]) =>
        [args].flat().map((entry) => ({ name, args: entry as object })),
      );
  const directives = [...existingList, ...add];

  if (!usesDirectivesByName(builder)) {
    return directives;
  }

  const byName: Record<string, object[]> = {};

  for (const { name, args } of directives) {
    byName[name] ??= [];
    byName[name].push(args ?? {});
  }

  return byName;
}

export const entityMapping = new WeakMap<
  // biome-ignore lint/suspicious/noExplicitAny: this is fine
  PothosSchemaTypes.SchemaBuilder<any>,
  Map<
    string,
    {
      key: Selection<object> | Selection<object>[];
      interfaceObject?: boolean;
      resolveReference?: (val: object, context: {}, info: GraphQLResolveInfo) => unknown;
    }
  >
>();

// biome-ignore lint/suspicious/noExplicitAny: this is fine
export const usedDirectives = new WeakMap<PothosSchemaTypes.SchemaBuilder<any>, Set<string>>();

export function getUsedDirectives<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
) {
  builder.toSchema();
  return [...(usedDirectives.get(builder) ?? new Set())]
    .map((d) => (d.startsWith('@') ? d : `@${d}`))
    .sort();
}

export function addUsedDirectives<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
  directives: string[],
): void {
  if (!usedDirectives.has(builder)) {
    usedDirectives.set(builder, new Set());
  }

  const set = usedDirectives.get(builder)!;
  for (const directive of directives) {
    set.add(directive);
  }
}
