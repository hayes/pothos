import { getDirectives, printSchemaWithDirectives } from '@graphql-tools/utils';
import SchemaBuilder from '@pothos/core';
import {
  buildSchema,
  DirectiveLocation,
  GraphQLDirective,
  GraphQLEnumType,
  GraphQLID,
  GraphQLInputObjectType,
  GraphQLInt,
  GraphQLScalarType,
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

  it('omits undefined values nested in args', () => {
    const builder = createBuilder();
    const directives = {
      custom: { a: { b: 1, c: undefined, d: null }, e: [{ f: 2, g: undefined }] },
    };
    builder.queryType({
      extensions: { directives },
      fields: (t) => ({ a: t.string({ resolve: () => '' }) }),
    });

    const { astNode } = builder.toSchema().getQueryType()!;
    expect(print(astNode!.directives![0])).toBe('@custom(a: { b: 1, d: null }, e: [{ f: 2 }])');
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

  it.each([
    true,
    false,
  ])('returns a directive once when args are not defined alphabetically (sortSchema: %s)', (sortSchema) => {
    const builder = createBuilder();
    builder.queryType({
      fields: (t) => ({
        sorted: t.string({ directives: { limit: { max: 1, window: 2 } }, resolve: () => '' }),
        unsorted: t.string({ directives: { limit: { window: 2, max: 1 } }, resolve: () => '' }),
        omitted: t.string({ directives: { limit: { max: 1 } }, resolve: () => '' }),
      }),
    });
    const directive = new GraphQLDirective({
      name: 'limit',
      locations: [DirectiveLocation.FIELD_DEFINITION],
      args: { window: { type: GraphQLInt, defaultValue: 5 }, max: { type: GraphQLInt } },
    });
    const schema = builder.toSchema({ directives: [directive], sortSchema });
    const { sorted, unsorted, omitted } = schema.getQueryType()!.getFields();

    expect(getDirectives(schema, sorted)).toEqual([{ name: 'limit', args: { max: 1, window: 2 } }]);
    expect(getDirectives(schema, unsorted)).toEqual([
      { name: 'limit', args: { max: 1, window: 2 } },
    ]);
    expect(getDirectives(schema, omitted)).toEqual([
      { name: 'limit', args: { max: 1, window: 5 } },
    ]);
  });

  it('prints a directive once when input object fields are not defined alphabetically', () => {
    const builder = createBuilder();
    builder.queryType({
      fields: (t) => ({
        hello: t.string({
          extensions: { directives: { limit: { value: { b: 'x', a: 1 } } } },
          resolve: () => '',
        }),
      }),
    });
    const directive = new GraphQLDirective({
      name: 'limit',
      locations: [DirectiveLocation.FIELD_DEFINITION],
      args: {
        value: {
          type: new GraphQLInputObjectType({
            name: 'Value',
            fields: { b: { type: GraphQLString }, a: { type: GraphQLInt } },
          }),
        },
      },
    });

    expect(
      printSchemaWithDirectives(builder.toSchema({ directives: [directive] })).match(
        /@limit\(value: \{/g,
      ),
    ).toHaveLength(1);
  });

  it('uses the first of two definitions with the same name', () => {
    const builder = createBuilder();
    builder.queryType({
      fields: (t) => ({
        hello: t.string({ directives: { limit: { max: 1 } }, resolve: () => '' }),
      }),
    });
    const other = new GraphQLDirective({
      name: 'limit',
      locations: [DirectiveLocation.FIELD_DEFINITION],
    });
    const schema = builder.toSchema({ directives: [limit, other] });

    expect(getDirectives(schema, schema.getQueryType()!.getFields().hello)).toEqual([
      { name: 'limit', args: { max: 1, window: 5 } },
    ]);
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
    ['dates', { type: new GraphQLScalarType({ name: 'Date' }), defaultValue: new Date(0) }],
    ['bigints', { type: new GraphQLScalarType({ name: 'BigInt' }), defaultValue: BigInt(10) }],
    ['JSON arrays', { type: new GraphQLScalarType({ name: 'JSON' }), defaultValue: [1, 2] }],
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
