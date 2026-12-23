import type SchemaBuilderClass from '@pothos/core';
import type { FieldSet } from '../../../src';

type Builder = typeof SchemaBuilderClass;

const directives = { useGraphQLToolsUnorderedDirectives: true };

/** Uses every directive option */
export function createOrdersSchema(SchemaBuilder: Builder) {
  const builder = new SchemaBuilder<{
    Scalars: {
      Currency: { Input: string; Output: string };
      Note: { Input: string; Output: string };
    };
    FederationScopes: 'orders:read' | 'orders:admin';
    FederationPolicies: 'support';
  }>({ plugins: ['directives', 'federation'], directives });

  builder.scalarType('Currency', { serialize: String, tag: 'public', cost: 1 });
  builder.scalarType('Note', { serialize: String, authenticated: true });

  const Status = builder.enumType('Status', {
    tag: 'public',
    requiresScopes: [['orders:read']],
    cost: 1,
    values: { OPEN: { tag: ['public', 'beta'] }, LOST: { inaccessible: true } },
  });

  const OrderFilter = builder.inputType('OrderFilter', {
    tag: 'public',
    fields: (t) => ({
      status: t.field({ type: Status, tag: 'public', cost: 2 }),
      internal: t.boolean({ inaccessible: true }),
    }),
  });

  const Invoice = builder.objectRef<{ amount: number }>('Invoice').implement({
    policy: [['support']],
    fields: (t) => ({
      amount: t.exposeInt('amount', { requiresScopes: [['orders:read'], ['orders:admin']] }),
      note: t.field({ type: 'Note', authenticated: true, resolve: () => 'note' }),
    }),
  });

  const Region = builder.objectRef<{ code: string }>('Region').implement({
    shareable: true,
    fields: (t) => ({ code: t.exposeString('code') }),
  });

  const User = builder.externalRef('User', builder.selection<{ id: string }>('id'), (key) => key);

  const Order = builder.objectRef<{ id: string; total: number }>('Order').implement({
    tag: 'public',
    cacheTag: ['orders', 'order-{$key.id}'],
    cost: 5,
    fields: (t) => ({
      id: t.exposeID('id', { nullable: false }),
      status: t.field({ type: Status, resolve: () => 'OPEN' as const }),
      invoice: t.field({ type: Invoice, resolve: ({ total }) => ({ amount: total }) }),
    }),
  });

  builder.asEntity(Order, {
    key: builder.selection<{ id: string }>('id'),
    resolveReference: ({ id }) => ({ id, total: Number(id) * 10 }),
  });

  const Payment = builder.objectRef<{ id: string }>('Payment').implement({
    fields: (t) => ({
      id: t.exposeID('id', { nullable: false }),
      amount: t.string({
        args: {
          currency: t.arg({ type: 'Currency', fromContext: '$customer { currency }' }),
          region: t.arg.string({ fromContext: '$customer { region { code } }' }),
        },
        resolve: (_payment, { currency, region }) => `10 ${currency} ${region}`,
      }),
    }),
  });

  builder.asEntity(Payment, {
    key: builder.selection<{ id: string }>('id'),
    resolveReference: (payment) => payment,
  });

  User.implement({
    federationContext: ['customer', 'user'],
    externalFields: (t) => ({
      id: t.id({ nullable: false }),
      currency: t.field({ type: 'Currency' }),
      region: t.field({ type: Region }),
    }),
    fields: (t) => ({
      payments: t.field({
        type: [Payment],
        args: { first: t.arg.int({ cost: 1 }) },
        listSize: {
          assumedSize: 10,
          slicingArguments: ['first'],
          requireOneSlicingArgument: false,
        },
        resolve: () => [{ id: '1' }],
      }),
      nickname: t.string({
        override: { from: 'accounts', label: 'percent(100)' },
        resolve: () => 'from orders',
      }),
    }),
  });

  const Node = builder.interfaceRef<{ id: string }>('Node').implement({
    tag: 'public',
    federationContext: 'node',
    resolveType: () => 'Shop',
    fields: (t) => ({ id: t.exposeID('id', { nullable: false }) }),
  });

  const Shop = builder.externalRef('Shop', builder.selection<{ id: string }>('id')).implement({
    interfaces: [Node],
    externalFields: (t) => ({ name: t.string() }),
    fields: (t) => ({ id: t.exposeID('id', { nullable: false }) }),
  });

  const SearchResult = builder.unionType('SearchResult', {
    types: [Shop],
    tag: 'public',
    federationContext: 'result',
    resolveType: () => 'Shop',
  });

  const provides = builder.selection('... on Shop { name }' as FieldSet<{ name: string }>);

  builder.queryType({
    tag: 'public',
    federationContext: 'root',
    fields: (t) => ({
      order: t.field({
        type: Order,
        nullable: true,
        args: { id: t.arg.id({ required: true }) },
        cacheTag: 'order-{$args.id}',
        resolve: (_root, { id }) => ({ id: String(id), total: 1 }),
      }),
      orders: t.field({
        type: [Order],
        args: { filter: t.arg({ type: OrderFilter }) },
        resolve: () => [],
      }),
      node: t.field({ type: Node, provides, resolve: () => ({ id: '1', name: 'provided' }) }),
      search: t.field({
        type: [SearchResult],
        provides,
        resolve: () => [{ id: '1', name: 'provided' }],
      }),
    }),
  });

  return builder.toSubGraphSchema({ tag: ['public', 'orders'] });
}

/** Owns the fields that are external to the orders subgraph */
export function createAccountsSchema(SchemaBuilder: Builder) {
  const builder = new SchemaBuilder<{
    Scalars: { Currency: { Input: string; Output: string } };
  }>({ plugins: ['directives', 'federation'], directives });

  builder.scalarType('Currency', { serialize: String });

  const Region = builder.objectRef<{ code: string }>('Region').implement({
    shareable: true,
    fields: (t) => ({ code: t.exposeString('code') }),
  });

  const User = builder.objectRef<{ id: string }>('User').implement({
    fields: (t) => ({
      id: t.exposeID('id', { nullable: false }),
      currency: t.field({ type: 'Currency', resolve: () => 'EUR' }),
      region: t.field({ type: Region, resolve: () => ({ code: 'NL' }) }),
      nickname: t.string({ resolve: () => 'from accounts' }),
    }),
  });

  builder.asEntity(User, {
    key: builder.selection<{ id: string }>('id'),
    resolveReference: (user) => user,
  });

  const Shop = builder.objectRef<{ id: string }>('Shop').implement({
    fields: (t) => ({
      id: t.exposeID('id', { nullable: false }),
      name: t.string({ shareable: true, resolve: () => 'from accounts' }),
    }),
  });

  builder.asEntity(Shop, {
    key: builder.selection<{ id: string }>('id'),
    resolveReference: (shop) => shop,
  });

  builder.queryType({
    fields: (t) => ({ me: t.field({ type: User, resolve: () => ({ id: '1' }) }) }),
  });

  return builder.toSubGraphSchema({});
}

/** Connectors have no options, so they are added with the directives plugin */
export function createConnectorsSchema(SchemaBuilder: Builder) {
  const builder = new SchemaBuilder({ plugins: ['directives', 'federation'], directives });
  const resolve = (): never => {
    throw new Error('Resolved by the router');
  };

  const Product = builder.externalRef('Product', builder.selection<{ id: string }>('id'));

  Product.implement({
    directives: {
      connect: {
        source: 'api',
        http: { GET: '/products/{$this.id}' },
        selection: 'id name',
      },
    },
    fields: (t) => ({
      id: t.exposeID('id', { nullable: false }),
      name: t.string({ resolve }),
      reviews: t.stringList({
        directives: {
          connect: [
            {
              source: 'api',
              http: { POST: '/reviews', body: 'product: $this.id' },
              selection: '$.reviews.text',
            },
          ],
        },
        resolve,
      }),
    }),
  });

  builder.queryType({
    fields: (t) => ({
      product: t.field({
        type: Product,
        nullable: true,
        args: { id: t.arg.id({ required: true }) },
        directives: {
          connect: {
            id: 'product',
            source: 'api',
            http: {
              GET: '/products/{$args.id}',
              headers: [
                { name: 'x-from', from: 'x-client' },
                { name: 'x-value', value: '10' },
              ],
              queryParams: 'locale: $config.locale',
            },
            selection: 'id\nname',
            entity: true,
            errors: { message: '$.error.message', extensions: 'code: $status' },
            isSuccess: '$status->eq(200)',
          },
        },
        resolve,
      }),
    }),
  });

  return builder.toSubGraphSchema({
    linkUrl: 'https://specs.apollo.dev/federation/v2.13',
    schemaDirectives: {
      link: { url: 'https://specs.apollo.dev/connect/v0.4', import: ['@connect', '@source'] },
      source: {
        name: 'api',
        http: {
          baseURL: 'http://localhost:4810/v1',
          headers: [{ name: 'x-api-key', from: 'x-api-key' }],
        },
        errors: { message: '$.error.message' },
        isSuccess: '$status->eq(200)',
      },
    },
  });
}
