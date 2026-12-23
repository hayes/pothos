import type { SchemaTypes } from '@pothos/core';
import type { GraphQLResolveInfo, GraphQLSchema } from 'graphql';
import type { KeyDirective, Selection } from './types.js';

export type DirectiveOption = DirectiveList | Record<string, object>;
export type DirectiveList = { name: string; args?: object }[];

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

function toDirectiveList(directives: DirectiveOption | undefined): DirectiveList {
  return Array.isArray(directives)
    ? directives
    : Object.entries(directives ?? {}).flatMap(([name, args]) =>
        [args].flat().map((entry) => ({ name, args: entry as object })),
      );
}

// Returns the format selected by `useGraphQLToolsUnorderedDirectives`
export function mergeDirectives<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
  existing: DirectiveOption | undefined,
  add: DirectiveList,
): DirectiveList | Record<string, object[]> {
  const directives = [...toDirectiveList(existing), ...add];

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
const usedDirectives = new WeakMap<PothosSchemaTypes.SchemaBuilder<any>, Set<string>>();

export function getUsedDirectives<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
) {
  return [...(usedDirectives.get(builder) ?? [])].map((name) => `@${name}`).sort();
}

export function addUsedDirectives<Types extends SchemaTypes>(
  builder: PothosSchemaTypes.SchemaBuilder<Types>,
  directives: DirectiveList,
): void {
  if (!usedDirectives.has(builder)) {
    usedDirectives.set(builder, new Set());
  }

  const used = usedDirectives.get(builder)!;
  for (const { name } of directives) {
    used.add(name);
  }
}

/** Lists the directives applied to types, fields, arguments, input fields, and enum values */
export function getAppliedDirectives(schema: GraphQLSchema) {
  return Object.values(schema.getTypeMap())
    .flatMap((type) => [
      type,
      ...('getValues' in type ? type.getValues() : []),
      ...('getFields' in type ? Object.values(type.getFields()) : []),
    ])
    .flatMap((node) => [node, ...('args' in node ? node.args : [])])
    .flatMap(({ extensions }) => toDirectiveList(extensions.directives as DirectiveOption));
}

// The federation 2.x versions that added directives after v2.6
export const directiveVersions: Record<string, number> = {
  '@context': 8,
  '@fromContext': 8,
  '@cost': 9,
  '@listSize': 9,
  '@cacheTag': 12,
};

export function defaultLinkUrl(
  imports: string[],
  usesOverrideLabel: boolean,
  connectLinkUrl: string | null,
) {
  // connect v0.1 needs federation v2.10, v0.2 needs v2.11, v0.3 needs v2.12, and v0.4 needs v2.13
  const connectVersion = Number(connectLinkUrl?.match(/\/v0\.(\d+)$/)?.[1] ?? 0);
  const version = Math.max(
    usesOverrideLabel ? 7 : 6,
    connectVersion && connectVersion + 9,
    ...imports.map((name) => directiveVersions[name] ?? 0),
  );

  return `https://specs.apollo.dev/federation/v2.${version}`;
}
