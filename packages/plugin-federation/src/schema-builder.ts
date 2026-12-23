import * as apolloSubgraph from '@apollo/subgraph';
import { entitiesResolver } from '@apollo/subgraph/dist/types.js';
import SchemaBuilder, {
  type MaybePromise,
  PothosSchemaError,
  type SchemaTypes,
} from '@pothos/core';
import {
  extendSchema,
  type GraphQLNamedType,
  GraphQLObjectType,
  type GraphQLResolveInfo,
  GraphQLSchema,
  isObjectType,
  lexicographicSortSchema,
  parse,
} from 'graphql';
import { ExternalEntityRef } from './external-ref.js';
import {
  type FieldSet,
  type Selection,
  type SelectionFromShape,
  selectionShapeKey,
} from './types.js';
import {
  type DirectiveOption,
  defaultLinkUrl,
  directiveVersions,
  entityMapping,
  getAppliedDirectives,
  getUsedDirectives,
  mergeDirectives,
  usesDirectivesByName,
} from './util.js';

const schemaBuilderProto = SchemaBuilder.prototype as PothosSchemaTypes.SchemaBuilder<SchemaTypes>;

// 2.15 added this export, and started reading directives from extensions
const readsDirectiveExtensions = 'entitiesResolver' in apolloSubgraph;

export function hasResolvableKey(type: GraphQLNamedType) {
  if (Array.isArray(type.extensions?.directives)) {
    return type.extensions?.directives.some(
      (d: { name: string; args: Record<string, unknown> }) =>
        d.name === 'key' && d.args.resolvable !== false,
    );
  }

  const directives = (type.extensions?.directives ?? {}) as {
    key?:
      | {
          resolvable?: boolean;
        }[]
      | {
          resolvable?: boolean;
        };
  };
  if (!('key' in directives)) {
    return false;
  }

  if (Array.isArray(directives.key)) {
    return directives.key.some((d) => d.resolvable !== false);
  }

  return directives.key?.resolvable !== false;
}

schemaBuilderProto.selection = <Shape extends object>(
  selection: FieldSet<Shape> | SelectionFromShape<Shape>,
) => ({
  selection,
  [selectionShapeKey]: {} as unknown as Shape,
});

schemaBuilderProto.keyDirective = <Shape extends object, Resolvable extends boolean = true>(
  key: Selection<Shape>,
  resolvable?: Resolvable,
) => ({
  ...key,
  resolvable,
});

schemaBuilderProto.externalRef = function externalRef<
  Name extends string,
  KeySelection extends Selection<object>,
  Shape extends object = KeySelection[typeof selectionShapeKey],
>(
  name: Name,
  key?: KeySelection | KeySelection[],
  resolveReference?: (
    parent: KeySelection[typeof selectionShapeKey],
    context: {},
    info: GraphQLResolveInfo,
  ) => MaybePromise<Shape | null | undefined>,
) {
  return new ExternalEntityRef<SchemaTypes, Shape, KeySelection>(this, name, {
    key,
    resolveReference,
  });
};

schemaBuilderProto.toSubGraphSchema = function toSubGraphSchema(
  this: PothosSchemaTypes.SchemaBuilder<SchemaTypes>,
  { linkUrl, federationDirectives, tag = [], connectors, ...options },
) {
  if (readsDirectiveExtensions && !usesDirectivesByName(this)) {
    throw new PothosSchemaError(
      '@apollo/subgraph 2.15 and later require `directives: { useGraphQLToolsUnorderedDirectives: true }` in the SchemaBuilder options (or `useGraphQLToolsUnorderedDirectives: true` with `defaults: "v3"`)',
    );
  }

  // The links depend on the directives in the schema, so it is built once without them
  const applied = getAppliedDirectives(this.toSchema(options));
  // Other sub-graphs should not affect the links, but AST nodes may still use any other import
  const used = getUsedDirectives(this).filter(
    (directive) =>
      !(directive === '@connect' || (!linkUrl && directive in directiveVersions)) ||
      applied.some(({ name }) => directive === `@${name}`),
  );
  const tags = [tag].flat();
  const sources = connectors?.sources ?? [];
  const connectDirectives = [
    ...(used.includes('@connect') ? ['@connect'] : []),
    ...(sources.length > 0 ? ['@source'] : []),
  ];
  const connectLinkUrl =
    connectDirectives.length > 0
      ? (connectors?.linkUrl ?? 'https://specs.apollo.dev/connect/v0.4')
      : null;
  const imports = [
    ...new Set([
      ...(federationDirectives ?? used.filter((name) => name !== '@connect')),
      ...(tags.length > 0 ? ['@tag'] : []),
      ...(options.composeDirectives ? ['@composeDirective'] : []),
    ]),
  ];
  const usesOverrideLabel =
    imports.includes('@override') &&
    applied.some(({ name, args }) => name === 'override' && (args as { label?: string }).label);

  const schema = this.toSchema({
    ...options,
    extensions: {
      ...options.extensions,
      directives: mergeDirectives(this, options.extensions?.directives as DirectiveOption, [
        {
          name: 'link',
          args: {
            url: linkUrl ?? defaultLinkUrl(imports, usesOverrideLabel, connectLinkUrl),
            import: imports,
          },
        },
        ...(connectLinkUrl
          ? [{ name: 'link', args: { url: connectLinkUrl, import: connectDirectives } }]
          : []),
        ...sources.map((source) => ({ name: 'source', args: source })),
        ...tags.map((name) => ({ name: 'tag', args: { name } })),
        ...(options.composeDirectives?.map((name) => ({
          name: 'composeDirective',
          args: {
            name,
          },
        })) ?? []),
      ]),
    },
  });

  const sdl = apolloSubgraph.printSubgraphSchema(lexicographicSortSchema(schema));

  const schemaWithQuery = schema.getQueryType()
    ? schema
    : new GraphQLSchema({
        ...schema.toConfig(),
        query: new GraphQLObjectType({ name: 'Query', fields: {} }),
      });
  const entities = Object.values(schema.getTypeMap())
    .filter((type) => isObjectType(type) && hasResolvableKey(type))
    .map((type) => type.name);

  // https://www.apollographql.com/docs/graphos/schema-design/federated-schemas/reference/subgraph-spec
  const federationTypes = parse(`
    extend type ${schemaWithQuery.getQueryType()!.name} {
      _service: _Service!
      ${entities.length > 0 ? '_entities(representations: [_Any!]!): [_Entity]!' : ''}
    }

    type _Service {
      sdl: String
    }

    ${entities.length > 0 ? `scalar _Any union _Entity = ${entities.join(' | ')}` : ''}
  `);

  const subGraphSchema = lexicographicSortSchema(extendSchema(schemaWithQuery, federationTypes));
  // extendSchema drops these in graphql 16
  subGraphSchema.extensions = schema.extensions;

  const { _service, _entities } = subGraphSchema.getQueryType()!.getFields();

  _service.resolve = () => ({ sdl });

  if (entities.length > 0) {
    _entities.resolve = (_source, { representations }, context, info) =>
      entitiesResolver({ representations, context, info });
  }

  return subGraphSchema;
};

schemaBuilderProto.asEntity = function asEntity(param, options) {
  if (!entityMapping.has(this)) {
    entityMapping.set(this, new Map());
  }

  this.configStore.onTypeConfig(param, (config) => {
    entityMapping.get(this)!.set(config.name, options);
  });
};
