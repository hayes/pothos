import { DirectiveLocation, GraphQLDirective, GraphQLInt, GraphQLString, graphql } from 'graphql';
import { vi } from 'vitest';

// 2.15 rewrote `@apollo/subgraph`: it stopped exporting the federation types, and prints
// directives from extensions as well as AST nodes.
describe.each(['@apollo/subgraph', 'apollo-subgraph-2.13'])('%s', (subgraph) => {
  async function load() {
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

  afterEach(() => {
    vi.doUnmock('@apollo/subgraph');
    vi.doUnmock('@apollo/subgraph/dist/types.js');
  });

  function createSchema(
    { SchemaBuilder }: Awaited<ReturnType<typeof load>>,
    unordered: boolean,
    plugins: ('directives' | 'federation')[],
  ) {
    const builder = new SchemaBuilder<{ Scalars: { Token: { Input: string; Output: string } } }>({
      plugins,
      directives: { useGraphQLToolsUnorderedDirectives: unordered },
    });
    const User = builder.objectRef<{ id: string; name: string }>('User').implement({
      fields: (t) => ({ id: t.exposeID('id'), name: t.exposeString('name') }),
    });
    builder.asEntity(User, {
      key: [
        builder.selection<{ id: string }>('id'),
        builder.selection<{ id: string; name: string }>('id name'),
      ],
      resolveReference: ({ id }) => ({ id: `resolved-${id}`, name: 'Ada' }),
    });
    builder.scalarType('Token', {
      serialize: String,
      extensions: { directives: [{ name: 'limit', args: { max: 1 } }] },
    });
    const Status = builder.enumType('Status', {
      values: {
        ON: { extensions: { directives: { tag: [{ name: 'value' }] } } },
      },
    });
    const Filter = builder.inputType('Filter', {
      fields: (t) => ({ name: t.string({ tag: 'input' }) }),
    });
    builder.queryType({
      fields: (t) => ({
        me: t.field({
          type: User,
          tag: ['a', 'b'],
          args: { filter: t.arg({ type: Filter, tag: 'arg' }) },
          extensions: { directives: [{ name: 'limit', args: { max: 5, unit: undefined } }] },
          resolve: () => ({ id: '1', name: 'Ada' }),
        }),
        status: t.field({ type: Status, resolve: () => 'ON' as const }),
        token: t.field({ type: 'Token', resolve: () => 'token' }),
      }),
    });

    return builder.toSubGraphSchema({
      directives: [
        new GraphQLDirective({
          name: 'limit',
          locations: [DirectiveLocation.FIELD_DEFINITION, DirectiveLocation.SCALAR],
          args: {
            max: { type: GraphQLInt },
            unit: { type: GraphQLString, defaultValue: 'second' },
          },
        }),
      ],
    });
  }

  it.each([
    { unordered: true, plugins: ['directives', 'federation'] as const },
    { unordered: true, plugins: ['federation', 'directives'] as const },
    ...(subgraph === '@apollo/subgraph'
      ? []
      : [
          { unordered: false, plugins: ['directives', 'federation'] as const },
          { unordered: false, plugins: ['federation', 'directives'] as const },
        ]),
  ])('builds a subgraph with $plugins and unordered: $unordered', async ({
    unordered,
    plugins,
  }) => {
    const modules = await load();
    const schema = createSchema(modules, unordered, [...plugins]);
    const { data, errors } = await graphql({
      schema,
      source: `{
        _service { sdl }
        _entities(representations: [{ __typename: "User", id: "7" }]) { ... on User { id } }
      }`,
    });
    expect(errors).toBeUndefined();
    expect(data!._entities).toEqual([{ id: 'resolved-7' }]);

    const { sdl } = data!._service as { sdl: string };
    const compact = sdl.replace(/\s+/g, ' ');

    expect(compact).toMatch(
      unordered ? /scalar Token @limit\(max: 1, unit: "second"\)/ : /scalar Token @limit\(max: 1\)/,
    );
    expect(compact).toMatch(/type User @key\(fields: "id"\) @key\(fields: "id name"\)/);
    expect(compact).not.toMatch(/_service|_entities|_Any|_Entity|_Service/);

    for (const printed of [compact, modules.printSubgraphSchema(schema).replace(/\s+/g, ' ')]) {
      expect(printed).not.toMatch(/@\d/);
      // The definition, the field and the scalar
      expect(printed.match(/@limit\(/g)).toHaveLength(3);
      expect(printed).toMatch(/@link\(url: "https:\/\/specs.apollo.dev\/federation\/v2.6"/);
      expect(printed).toMatch(/@tag\(name: "a"\) @tag\(name: "b"\)/);
      expect(printed.match(/@tag\(name: "(value|input|arg)"\)/g)).toHaveLength(3);
    }
  });

  if (subgraph === '@apollo/subgraph') {
    it('requires directives to be keyed by name', async () => {
      const modules = await load();
      expect(() => createSchema(modules, false, ['directives', 'federation'])).toThrow(
        'require `directives: { useGraphQLToolsUnorderedDirectives: true }`',
      );
    });
  }

  it('prints a subgraph without a query type', async () => {
    const { SchemaBuilder, printSubgraphSchema } = await load();
    const builder = new SchemaBuilder({
      plugins: ['directives', 'federation'],
      directives: { useGraphQLToolsUnorderedDirectives: true },
    });
    const User = builder.objectRef<{ id: string }>('User').implement({
      fields: (t) => ({ id: t.exposeID('id') }),
    });
    builder.asEntity(User, {
      key: builder.selection<{ id: string }>('id'),
      resolveReference: (user) => user,
    });
    const schema = builder.toSubGraphSchema({});
    const { data, errors } = await graphql({
      schema,
      source: '{ _service { sdl } }',
    });
    expect(errors).toBeUndefined();
    expect((data!._service as { sdl: string }).sdl).toMatchSnapshot();
    expect(printSubgraphSchema(schema).includes('_service: _Service!')).toBe(
      subgraph === '@apollo/subgraph',
    );
  });
});
