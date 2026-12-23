import { IntrospectAndCompose, LocalGraphQLDataSource } from '@apollo/gateway';
import SchemaBuilder from '@pothos/core';
import DirectivesPlugin from '@pothos/plugin-directives';
import SubGraphPlugin from '@pothos/plugin-sub-graph';
import { type GraphQLSchema, graphql } from 'graphql';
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

describe('links', () => {
  type Builder = ReturnType<typeof createBuilder>;
  type QueryFields = NonNullable<NonNullable<Parameters<Builder['queryType']>[0]>['fields']>;

  async function getLinks(
    fields: QueryFields,
    options: Parameters<Builder['toSubGraphSchema']>[0] = {},
  ) {
    const builder = createBuilder();
    builder.queryType({ fields });
    const sdl = await getSDL(builder.toSubGraphSchema(options));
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

  it('ignores labels and connectors outside of the current sub-graph', async () => {
    const builder = new SchemaBuilder<{ SubGraphs: 'a' | 'b' }>({
      plugins: [DirectivesPlugin, SubGraphPlugin, FederationPlugin],
      directives: { useGraphQLToolsUnorderedDirectives: true },
      subGraphs: { defaultForTypes: ['a', 'b'] },
    });
    builder.queryType({
      fields: (t) => ({
        a: t.string({ subGraphs: ['a'], override: { from: 'other' }, resolve }),
        b: t.string({
          subGraphs: ['b'],
          override: { from: 'other', label: 'percent(5)' },
          connect: { selection: '$("b")' },
          resolve,
        }),
      }),
    });

    const a = await getSDL(builder.toSubGraphSchema({ subGraph: 'a' }));
    expect(a).toContain('federation/v2.6');
    expect(a).not.toContain('connect');

    const b = await getSDL(builder.toSubGraphSchema({ subGraph: 'b' }));
    expect(b).toContain('federation/v2.13');
    expect(b).toContain('connect/v0.4');
  });

  it('imports @tag for schema tags', async () => {
    const fields: QueryFields = (t) => ({ a: t.string({ resolve }) });

    expect(await getLinks(fields, { tag: 'a', federationDirectives: ['@key'] })).toEqual([
      ['federation/v2.6', '@key', '@tag'],
    ]);
  });

  it('links connect next to custom links', async () => {
    const fields: QueryFields = (t) => ({
      a: t.string({ connect: { http: { GET: 'https://a.dev' }, selection: '$' }, resolve }),
    });

    expect(await getLinks(fields)).toEqual([['federation/v2.13'], ['connect/v0.4', '@connect']]);
    expect(
      await getLinks(fields, {
        connectors: {
          linkUrl: 'https://specs.apollo.dev/connect/v0.2',
          sources: [{ name: 'a', http: { baseURL: 'https://a.dev' } }],
        },
        composeDirectives: ['@custom'],
        schemaDirectives: {
          link: { url: 'https://example.com/custom/v1.0', import: ['@custom'] },
        },
      }),
    ).toEqual([
      ['federation/v2.11', '@composeDirective'],
      ['connect/v0.2', '@connect', '@source'],
      ['example.com/custom/v1.0', '@custom'],
    ]);
  });
});
