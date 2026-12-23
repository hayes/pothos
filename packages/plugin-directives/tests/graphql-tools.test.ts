import { getDirectives, printSchemaWithDirectives } from '@graphql-tools/utils';
import SchemaBuilder from '@pothos/core';
import { DirectiveLocation, GraphQLDirective, GraphQLInt, GraphQLString } from 'graphql';
import DirectivesPlugin from '../src';

const limit = new GraphQLDirective({
  name: 'limit',
  locations: [DirectiveLocation.FIELD_DEFINITION, DirectiveLocation.OBJECT],
  isRepeatable: true,
  args: {
    max: { type: GraphQLInt },
    scope: { type: GraphQLString },
    window: { type: GraphQLInt, defaultValue: 5 },
  },
});

function createBuilder() {
  return new SchemaBuilder<{
    Directives: {
      limit: {
        locations: 'FIELD_DEFINITION' | 'OBJECT';
        args: { max?: number; scope?: string; window?: number };
      };
    };
  }>({
    plugins: [DirectivesPlugin],
    directives: { useGraphQLToolsUnorderedDirectives: true },
  });
}

describe('reading directives with graphql-tools', () => {
  it.each([
    ['args in definition order', { max: 1, scope: 'a', window: 2 }, { window: 2 }],
    ['args in a different order', { window: 2, scope: 'a', max: 1 }, { window: 2 }],
    ['an omitted default', { max: 1, scope: 'a' }, { window: 5 }],
    ['an undefined default', { max: 1, scope: 'a', window: undefined }, { window: 5 }],
  ])('returns a directive once with %s', (_, args, expected) => {
    const builder = createBuilder();
    builder.queryType({
      directives: { limit: args },
      fields: (t) => ({ hello: t.string({ directives: { limit: args }, resolve: () => '' }) }),
    });

    const schema = builder.toSchema({ directives: [limit] });
    const query = schema.getQueryType()!;
    const directives = [{ name: 'limit', args: { max: 1, scope: 'a', ...expected } }];

    expect(getDirectives(schema, query)).toEqual(directives);
    expect(getDirectives(schema, query.getFields().hello)).toEqual(directives);
    // The definition, the type and the field
    expect(printSchemaWithDirectives(schema).match(/@limit\(/g)).toHaveLength(3);
  });

  it('keeps repeated directives and leaves the provided options unchanged', () => {
    const builder = createBuilder();
    const directives = Object.freeze({ limit: Object.freeze([{ max: 1 }, { max: 2 }]) });
    builder.queryType({
      fields: (t) => ({
        hello: t.string({ extensions: { directives }, resolve: () => '' }),
      }),
    });

    const schema = builder.toSchema({ directives: [limit] });

    expect(getDirectives(schema, schema.getQueryType()!.getFields().hello)).toEqual([
      { name: 'limit', args: { max: 1, window: 5 } },
      { name: 'limit', args: { max: 2, window: 5 } },
    ]);
    expect(directives).toEqual({ limit: [{ max: 1 }, { max: 2 }] });
  });
});
