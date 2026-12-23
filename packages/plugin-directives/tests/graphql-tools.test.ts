import { getDirectives, printSchemaWithDirectives } from '@graphql-tools/utils';
import SchemaBuilder from '@pothos/core';
import {
  buildSchema,
  DirectiveLocation,
  GraphQLDirective,
  GraphQLEnumType,
  GraphQLID,
  GraphQLInt,
  GraphQLString,
  print,
} from 'graphql';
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

function createBuilder(unordered = true) {
  return new SchemaBuilder<{
    Directives: {
      limit: {
        locations: 'FIELD_DEFINITION' | 'OBJECT';
        args: { max?: number; scope?: string; window?: number };
      };
    };
  }>({
    plugins: [DirectivesPlugin],
    directives: { useGraphQLToolsUnorderedDirectives: unordered },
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

  it('fills in defaults for directives defined in SDL', () => {
    const builder = createBuilder();
    builder.queryType({
      fields: (t) => ({
        hello: t.string({ directives: { limit: { max: 1 } }, resolve: () => '' }),
      }),
    });
    const directive = buildSchema(
      'directive @limit(max: Int, window: Int = 5) on FIELD_DEFINITION',
    ).getDirective('limit')!;
    const schema = builder.toSchema({ directives: [directive] });

    expect(getDirectives(schema, schema.getQueryType()!.getFields().hello)).toEqual([
      { name: 'limit', args: { max: 1, window: 5 } },
    ]);
  });

  it.each([
    [
      'enum values',
      {
        type: new GraphQLEnumType({ name: 'Level', values: { LOW: { value: 1 } } }),
        defaultValue: 1,
      },
    ],
    ['numeric IDs', { type: GraphQLID, defaultValue: '1' }],
  ])('prints a directive once when a default has %s', (_, arg) => {
    const builder = createBuilder();
    builder.queryType({
      fields: (t) => ({ hello: t.string({ directives: { limit: {} }, resolve: () => '' }) }),
    });
    const directive = new GraphQLDirective({
      name: 'limit',
      locations: [DirectiveLocation.FIELD_DEFINITION],
      args: { value: arg },
    });

    expect(printSchemaWithDirectives(builder.toSchema({ directives: [directive] }))).toMatch(
      /hello: String @limit\s*}/,
    );
  });

  it.each([
    true,
    false,
  ])('omits undefined args without a definition (unordered: %s)', (unordered) => {
    const builder = createBuilder(unordered);
    builder.queryType({
      fields: (t) => ({
        hello: t.string({
          directives: { limit: { max: 1, scope: undefined } },
          resolve: () => '',
        }),
      }),
    });
    const { hello } = builder.toSchema().getQueryType()!.getFields();

    expect(hello.astNode!.directives!.map((node) => print(node))).toEqual(['@limit(max: 1)']);
  });
});
