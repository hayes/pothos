import { IntrospectAndCompose, LocalGraphQLDataSource } from '@apollo/gateway';
import SchemaBuilder from '@pothos/core';
import type {} from '@pothos/plugin-add-graphql';
import DirectivesPlugin from '@pothos/plugin-directives';
import SubGraphPlugin from '@pothos/plugin-sub-graph';
import { buildSchema, type GraphQLSchema, graphql } from 'graphql';
import { vi } from 'vitest';
import FederationPlugin from '../src';
import {
  createAccountsSchema,
  createConnectorsSchema,
  createOrdersSchema,
} from './example/directives/schema';
import { loadWithSubgraph, subgraphVersions, unmockSubgraph } from './load-subgraph';

async function getSDL(schema: GraphQLSchema) {
  const { data, errors } = await graphql({ schema, source: '{ _service { sdl } }' });
  expect(errors).toBeUndefined();
  return (data!._service as { sdl: string }).sdl;
}

function createBuilder() {
  return new SchemaBuilder({
    plugins: [DirectivesPlugin, FederationPlugin],
    directives: { useGraphQLToolsUnorderedDirectives: true },
  });
}

describe.each(subgraphVersions)('directives with %s', (subgraph) => {
  afterEach(unmockSubgraph);

  it.each([
    ['orders', createOrdersSchema],
    ['accounts', createAccountsSchema],
    ['connectors', createConnectorsSchema],
  ])('prints the %s subgraph', async (_name, create) => {
    const modules = await loadWithSubgraph(subgraph);
    expect(await getSDL(create(modules.SchemaBuilder))).toMatchSnapshot();
  });

  it('builds a sub-graph when its AST nodes use directives from another one', async () => {
    const { SchemaBuilder: Builder } = await loadWithSubgraph(subgraph);
    await import('@pothos/plugin-sub-graph');
    const builder = new Builder<{ SubGraphs: 'a' | 'b' }>({
      // The AST nodes are added before the schema is split into sub-graphs
      plugins: ['subGraph', 'directives', 'federation'],
      directives: { useGraphQLToolsUnorderedDirectives: true },
      subGraphs: { defaultForTypes: ['a', 'b'] },
    });
    builder.queryType({
      fields: (t) => ({
        x: t.string({ subGraphs: ['a'], tag: 'x', resolve: () => '' }),
        y: t.string({ subGraphs: ['b'], shareable: true, resolve: () => '' }),
      }),
    });

    const sdl = await getSDL(builder.toSubGraphSchema({ subGraph: 'a' }));
    expect(sdl).toContain('federation/v2.6');
    expect(sdl).toContain('x: String @tag(name: "x")');
  });

  it.each(['schemaDirectives', 'extensions'])('imports @tag for %s', async (option) => {
    const { SchemaBuilder: Builder } = await loadWithSubgraph(subgraph);
    await import('@pothos/plugin-sub-graph');
    const builder = new Builder<{ SubGraphs: 'a' | 'b' }>({
      plugins: ['directives', 'subGraph', 'federation'],
      directives: { useGraphQLToolsUnorderedDirectives: true },
      subGraphs: { defaultForTypes: ['a', 'b'] },
    });
    builder.queryType({
      fields: (t) => ({
        x: t.string({ subGraphs: ['a'], resolve: () => '' }),
        y: t.string({ subGraphs: ['b'], tag: 'y', resolve: () => '' }),
      }),
    });

    const directives = { tag: { name: 's' } };
    const sdl = await getSDL(
      builder.toSubGraphSchema({
        subGraph: 'a',
        ...(option === 'extensions'
          ? { extensions: { directives } }
          : { schemaDirectives: directives }),
      }),
    );
    expect(sdl).toMatch(/import: \[\s*"@tag"\s*\]/);
    expect(sdl).toContain('@tag(name: "s")');
  });

  it('imports @key for types that only have it in their AST nodes', async () => {
    const { SchemaBuilder: Builder } = await loadWithSubgraph(subgraph);
    await import('@pothos/plugin-add-graphql');
    const builder = new Builder({
      plugins: ['addGraphQL', 'directives', 'federation'],
      directives: { useGraphQLToolsUnorderedDirectives: true },
      add: {
        schema: buildSchema(`
          directive @key(fields: String!) on OBJECT
          type Query { thing: Thing }
          type Thing @key(fields: "id") { id: ID }
        `),
      },
    });
    builder
      .externalRef('Value')
      .implement({ fields: (t) => ({ a: t.string({ resolve: () => '' }) }) });

    const sdl = await getSDL(builder.toSubGraphSchema({}));
    expect(sdl).toMatch(/import: \[[^\]]*"@key"/);
    expect(sdl).toMatch(/type Thing\s+@key\(fields: "id"\)/);
  });
});

// The JS gateway can't execute @context or connectors, so this only checks composition
it('composes', async () => {
  const schemas: Record<string, GraphQLSchema> = {
    accounts: createAccountsSchema(SchemaBuilder),
    connectors: createConnectorsSchema(SchemaBuilder),
    orders: createOrdersSchema(SchemaBuilder),
  };
  const { supergraphSdl } = await new IntrospectAndCompose({
    subgraphs: Object.keys(schemas).map((name) => ({ name, url: `http://${name}` })),
  }).initialize({
    update: () => undefined,
    healthCheck: async () => undefined,
    getDataSource: ({ name }) => new LocalGraphQLDataSource(schemas[name]),
  });

  for (const line of [
    'context: "orders__customer", name: "currency"',
    'overrideLabel: "percent(100)"',
    'provides: "... on Shop { name }"',
    'name: "federation__cacheTag"',
    'name: "connect"',
    'name: "source"',
  ]) {
    expect(supergraphSdl).toContain(line);
  }
});

it('adds directives to root types', async () => {
  const builder = createBuilder();
  builder.queryType({
    shareable: true,
    authenticated: true,
    requiresScopes: [['a']],
    policy: [['b']],
    cost: 1,
    fields: (t) => ({
      a: t.string({ resolve: () => '' }),
    }),
  });
  const sdl = await getSDL(builder.toSubGraphSchema({}));

  const query = sdl.match(/type Query ([^{]*){/)![1];
  for (const directive of [
    '@shareable',
    '@authenticated',
    '@requiresScopes(scopes: [["a"]])',
    '@policy(policies: [["b"]])',
    '@cost(weight: 1)',
  ]) {
    expect(query).toContain(directive);
  }
});

it('rejects default values for context arguments', () => {
  const builder = createBuilder();
  builder.queryType({
    fields: (t) => ({
      a: t.string({
        args: { b: t.arg.string({ fromContext: '$c { d }', defaultValue: 'e' }) },
        resolve: () => '',
      }),
    }),
  });

  expect(() => builder.toSubGraphSchema({})).toThrow(
    'Argument b of Query.a can not have a default value because it uses fromContext',
  );
});

describe('links', () => {
  type Builder = ReturnType<typeof createBuilder>;
  type QueryFields = NonNullable<NonNullable<Parameters<Builder['queryType']>[0]>['fields']>;

  function getLinks(fields: QueryFields, options: Parameters<Builder['toSubGraphSchema']>[0] = {}) {
    const builder = createBuilder();
    builder.queryType({ fields });
    return readLinks(builder.toSubGraphSchema(options));
  }

  async function readLinks(schema: GraphQLSchema) {
    const sdl = await getSDL(schema);
    return [...sdl.matchAll(/@link\(url: "https:\/\/([^"]+)", import: \[([^\]]*)\]/g)].map(
      ([, url, imports]) => [
        url.replace('specs.apollo.dev/', ''),
        ...imports
          .split(/[\s,]+/)
          .filter(Boolean)
          .map((name) => name.replaceAll('"', '')),
      ],
    );
  }

  const resolve = () => 'value';

  it('links the lowest version that supports the used directives', async () => {
    expect(await getLinks((t) => ({ a: t.string({ tag: 'a', resolve }) }))).toEqual([
      ['federation/v2.6', '@tag'],
    ]);
    expect(
      await getLinks((t) => ({ a: t.string({ override: { from: 'other' }, resolve }) })),
    ).toEqual([['federation/v2.6', '@override']]);
    expect(
      await getLinks((t) => ({
        a: t.string({ override: { from: 'other', label: 'percent(5)' }, resolve }),
        b: t.string({ override: { from: 'other' }, resolve }),
      })),
    ).toEqual([['federation/v2.7', '@override']]);
    expect(
      await getLinks((t) => ({
        a: t.string({ args: { b: t.arg.string({ fromContext: '$b { c }' }) }, resolve }),
      })),
    ).toEqual([['federation/v2.8', '@fromContext']]);
    expect(await getLinks((t) => ({ a: t.string({ cost: 1, resolve }) }))).toEqual([
      ['federation/v2.9', '@cost'],
    ]);
    expect(await getLinks((t) => ({ a: t.string({ cost: 1, cacheTag: 'a', resolve }) }))).toEqual([
      ['federation/v2.12', '@cacheTag', '@cost'],
    ]);
  });

  it('uses the provided link url and directives', async () => {
    const fields: QueryFields = (t) => ({ a: t.string({ cost: 1, resolve }) });

    expect(
      await getLinks(fields, { linkUrl: 'https://specs.apollo.dev/federation/v2.10' }),
    ).toEqual([['federation/v2.10', '@cost']]);
    expect(await getLinks(fields, { federationDirectives: ['@key'] })).toEqual([
      ['federation/v2.6', '@key'],
    ]);
    expect(await getLinks(fields, { federationDirectives: ['@listSize'] })).toEqual([
      ['federation/v2.9', '@listSize'],
    ]);
  });

  it('finds directives on every kind of type, field, and value', async () => {
    const builder = createBuilder();
    const Input = builder.inputType('Input', {
      fields: (t) => ({ a: t.string({ cost: 1 }) }),
    });
    const Enum = builder.enumType('Enum', { values: { A: { inaccessible: true } } });
    builder.queryType({
      fields: (t) => ({
        a: t.string({
          args: { input: t.arg({ type: Input }), b: t.arg.string({ tag: 'a' }) },
          resolve,
        }),
        b: t.field({ type: Enum, shareable: true, resolve: () => 'A' as const }),
      }),
    });

    expect(await readLinks(builder.toSubGraphSchema({}))).toEqual([
      ['federation/v2.9', '@cost', '@inaccessible', '@shareable', '@tag'],
    ]);
  });

  it('links v2.7 for labels on entity fields', async () => {
    const builder = createBuilder();
    const User = builder.objectRef<{ id: string }>('User').implement({
      fields: (t) => ({
        id: t.exposeID('id', { override: { from: 'other', label: 'percent(5)' } }),
      }),
    });
    builder.asEntity(User, {
      key: builder.selection<{ id: string }>('id'),
      resolveReference: (user) => user,
    });
    builder.queryType({ fields: (t) => ({ a: t.string({ resolve }) }) });

    expect(await readLinks(builder.toSubGraphSchema({}))).toEqual([
      ['federation/v2.7', '@key', '@override'],
    ]);
  });

  it('only links manually applied directives when they are imported', async () => {
    const override: QueryFields = (t) => ({
      a: t.string({ directives: { override: { from: 'other', label: 'percent(5)' } }, resolve }),
    });
    expect(await getLinks(override)).toEqual([['federation/v2.6']]);
    expect(await getLinks(override, { federationDirectives: ['@override'] })).toEqual([
      ['federation/v2.7', '@override'],
    ]);

    expect(
      await getLinks(
        (t) => ({ a: t.string({ directives: { connect: { selection: '$("a")' } }, resolve }) }),
        {
          linkUrl: 'https://specs.apollo.dev/federation/v2.13',
          schemaDirectives: {
            link: { url: 'https://specs.apollo.dev/connect/v0.4', import: ['@connect'] },
          },
        },
      ),
    ).toEqual([['federation/v2.13'], ['connect/v0.4', '@connect']]);
  });

  it('ignores newer directives outside of the current sub-graph', async () => {
    const builder = new SchemaBuilder<{ SubGraphs: 'a' | 'b' | 'c' }>({
      plugins: [DirectivesPlugin, SubGraphPlugin, FederationPlugin],
      directives: { useGraphQLToolsUnorderedDirectives: true },
      subGraphs: { defaultForTypes: ['a', 'b', 'c'] },
    });
    builder.queryType({
      fields: (t) => ({
        a: t.string({ subGraphs: ['a'], override: { from: 'other' }, resolve }),
        b: t.string({
          subGraphs: ['b'],
          override: { from: 'other', label: 'percent(5)' },
          resolve,
        }),
        c: t.string({ subGraphs: ['c'], tag: 'c', cost: 1, cacheTag: 'c', resolve }),
      }),
    });

    expect(await readLinks(builder.toSubGraphSchema({ subGraph: 'a' }))).toEqual([
      ['federation/v2.6', '@override', '@tag'],
    ]);
    expect(await readLinks(builder.toSubGraphSchema({ subGraph: 'b' }))).toEqual([
      ['federation/v2.7', '@override', '@tag'],
    ]);
    expect(await readLinks(builder.toSubGraphSchema({ subGraph: 'c' }))).toEqual([
      ['federation/v2.12', '@cacheTag', '@cost', '@override', '@tag'],
    ]);
  });

  it('imports @tag for schema tags', async () => {
    const fields: QueryFields = (t) => ({ a: t.string({ resolve }) });

    expect(await getLinks(fields, { tag: 'a', federationDirectives: ['@key'] })).toEqual([
      ['federation/v2.6', '@key', '@tag'],
    ]);
  });

  it('accepts lists of schema directives', async () => {
    const builder = createBuilder();
    builder.queryType({ fields: (t) => ({ a: t.string({ resolve }) }) });
    const sdl = await getSDL(
      builder.toSubGraphSchema({
        linkUrl: 'https://specs.apollo.dev/federation/v2.13',
        schemaDirectives: [
          {
            name: 'link',
            args: { url: 'https://specs.apollo.dev/connect/v0.4', import: ['@source'] },
          },
          { name: 'source', args: { name: 'a', http: { baseURL: 'https://a.dev' } } },
          { name: 'source', args: { name: 'b', http: { baseURL: 'https://b.dev' } } },
        ],
      }),
    );

    expect(sdl).toContain('federation/v2.13');
    expect(sdl).toContain('connect/v0.4');
    expect(sdl).toContain('@source(name: "a"');
    expect(sdl).toContain('@source(name: "b"');
  });

  it('links v2.8 for contexts on types', async () => {
    const builder = createBuilder();
    builder.queryType({
      federationContext: 'root',
      fields: (t) => ({ a: t.string({ resolve }) }),
    });

    expect(await readLinks(builder.toSubGraphSchema({}))).toEqual([
      ['federation/v2.8', '@context'],
    ]);
  });

  it('keeps imports from other sub-graphs with an explicit link url', async () => {
    const builder = new SchemaBuilder<{ SubGraphs: 'a' | 'b' }>({
      plugins: [DirectivesPlugin, SubGraphPlugin, FederationPlugin],
      directives: { useGraphQLToolsUnorderedDirectives: true },
      subGraphs: { defaultForTypes: ['a', 'b'] },
    });
    builder.queryType({
      fields: (t) => ({
        a: t.string({ subGraphs: ['a'], resolve }),
        b: t.string({ subGraphs: ['b'], cost: 1, resolve }),
      }),
    });

    expect(
      await readLinks(
        builder.toSubGraphSchema({
          subGraph: 'a',
          linkUrl: 'https://specs.apollo.dev/federation/v2.9',
        }),
      ),
    ).toEqual([['federation/v2.9', '@cost']]);
  });

  it('only builds the schema twice when the link depends on it', () => {
    const linkUrl = 'https://specs.apollo.dev/federation/v2.7';

    for (const [options, builds] of [
      [{}, 2],
      [{ linkUrl }, 2],
      [{ federationDirectives: ['@key'] }, 1],
      [{ federationDirectives: ['@override'] }, 2],
      [{ federationDirectives: ['@override'], linkUrl }, 1],
    ] as const) {
      const builder = createBuilder();
      builder.queryType({ fields: (t) => ({ a: t.string({ resolve }) }) });
      const toSchema = vi.spyOn(builder, 'toSchema');
      builder.toSubGraphSchema(options as Parameters<Builder['toSubGraphSchema']>[0]);
      expect(toSchema).toHaveBeenCalledTimes(builds);
    }
  });
});

it('ignores null tags', async () => {
  const builder = createBuilder();
  builder.queryType({
    fields: (t) => ({ a: t.string({ tag: null as never, resolve: () => '' }) }),
  });

  expect(await getSDL(builder.toSubGraphSchema({}))).not.toContain('@tag');
});
