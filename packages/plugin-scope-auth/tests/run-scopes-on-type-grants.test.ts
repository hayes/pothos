import SchemaBuilder, {
  BasePlugin,
  type MaybePromise,
  type PothosOutputFieldConfig,
  type SchemaTypes,
} from '@pothos/core';
import { type GraphQLFieldResolver, graphql, parse, subscribe } from 'graphql';
import { vi } from 'vitest';
import { getDatamodel } from '../prisma/generated';
import ScopeAuthPlugin from '../src';
import { db } from './example/db';

function createSchema() {
  const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
    plugins: [ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({ denied: false }) },
  });

  const article = { title: 'title' };

  const Article = builder.objectRef<typeof article>('Article').implement({
    runScopesOnType: true,
    authScopes: { denied: true, $granted: 'readArticle' },
    fields: (t) => ({ title: t.exposeString('title') }),
  });

  const Post = builder.objectRef<{}>('Post').implement({
    fields: (t) => ({
      article: t.field({ type: Article, grantScopes: ['readArticle'], resolve: () => article }),
      articles: t.field({
        type: [Article],
        grantScopes: ['readArticle'],
        resolve: () => [article, article],
      }),
      ungrantedArticle: t.field({ type: Article, nullable: true, resolve: () => article }),
    }),
  });

  builder.queryType({
    fields: (t) => ({
      article: t.field({ type: Article, grantScopes: ['readArticle'], resolve: () => article }),
      articles: t.field({
        type: [Article],
        grantScopes: ['readArticle'],
        resolve: () => [article],
      }),
      post: t.field({ type: Post, resolve: () => ({}) }),
    }),
  });

  return builder.toSchema();
}

describe('$granted on a type with runScopesOnType', () => {
  const schema = createSchema();

  it.each([
    '{ article { title } }',
    '{ articles { title } }',
    '{ post { article { title } } }',
    '{ post { articles { title } } }',
  ])('admits a record that the field returning it grants: %s', async (source) => {
    const result = await graphql({ schema, source, contextValue: {} });

    expect(result.errors).toBeUndefined();
  });

  it('refuses a record that no field grants', async () => {
    const result = await graphql({
      schema,
      source: '{ post { ungrantedArticle { title } } }',
      contextValue: {},
    });

    expect(result.data).toEqual({ post: { ungrantedArticle: null } });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'Not authorized to read fields for Article',
    ]);
  });
});

interface Row {
  id: number;
  open: boolean;
  loaded?: boolean;
}

const rows: Row[] = [
  { id: 1, open: true },
  { id: 2, open: false },
];

function createListSchema({
  runScopesOnType,
  loadParent = false,
}: {
  runScopesOnType: boolean;
  loadParent?: boolean;
}) {
  const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
    plugins: [ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({ denied: false }) },
  });

  // Grants a scope to the fields of an open row only.
  const RowRef = builder.objectRef<Row>('Row').implement({
    runScopesOnType,
    // A loaded parent is a new object, so grants must not be keyed by it.
    extensions: loadParent
      ? { pothosScopeAuthParent: (parent: unknown) => ({ ...(parent as Row) }) }
      : undefined,
    grantScopes: (row) => (row.open ? ['readSecret'] : []),
    fields: (t) => ({
      id: t.exposeInt('id'),
      secret: t.string({
        nullable: true,
        authScopes: { $granted: 'readSecret' },
        resolve: (row) => `secret ${row.id}`,
      }),
      withAuthSecret: t.withAuth({ $granted: 'readSecret' }).string({
        nullable: true,
        resolve: (row) => `withAuth ${row.id}`,
      }),
      anySecret: t.string({
        nullable: true,
        authScopes: { $any: { denied: true, $granted: 'readSecret' } },
        resolve: (row) => `any ${row.id}`,
      }),
      allSecret: t.string({
        nullable: true,
        authScopes: { $all: { $granted: 'readSecret' } },
        resolve: (row) => `all ${row.id}`,
      }),
      fnSecret: t.string({
        nullable: true,
        authScopes: () => ({ $granted: 'readSecret' }),
        resolve: (row) => `fn ${row.id}`,
      }),
      asyncFnSecret: t.string({
        nullable: true,
        authScopes: () => Promise.resolve({ $granted: 'readSecret' }),
        resolve: (row) => `asyncFn ${row.id}`,
      }),
      fromList: t.string({
        nullable: true,
        authScopes: { $granted: 'fromList' },
        resolve: (row) => `fromList ${row.id}`,
      }),
      fromListFn: t.string({
        nullable: true,
        authScopes: () => ({ $granted: 'fromList' }),
        resolve: (row) => `fromListFn ${row.id}`,
      }),
    }),
  });

  // Admits an open row, and a closed row only through a field granting `readGated`.
  const Gated = builder.objectRef<Row>('Gated').implement({
    runScopesOnType,
    authScopes: (row) => (row.open ? true : { $granted: 'readGated' }),
    grantScopes: (row) => (row.open ? ['readGated'] : []),
    fields: (t) => ({ id: t.exposeInt('id') }),
  });

  builder.queryType({
    fields: (t) => ({
      rows: t.field({ type: [RowRef], resolve: () => rows }),
      grantedRows: t.field({ type: [RowRef], grantScopes: ['fromList'], resolve: () => rows }),
      gated: t.field({
        type: [Gated],
        nullable: { list: false, items: true },
        resolve: () => rows,
      }),
      nested: t.field({
        type: t.listRef(t.listRef(Gated)),
        grantScopes: ['readGated'],
        resolve: () => [rows],
      }),
      nestedRows: t.field({
        type: t.listRef(t.listRef(RowRef)),
        resolve: () => [rows],
      }),
    }),
  });

  return builder.toSchema();
}

describe.each([
  { runScopesOnType: false },
  { runScopesOnType: true },
  { runScopesOnType: true, loadParent: true },
])('grants for list items (%o)', (options) => {
  const schema = createListSchema(options);

  it("applies a row's type grants to its own fields only", async () => {
    const result = await graphql({
      schema,
      source: '{ rows { id secret withAuthSecret anySecret allSecret } }',
      contextValue: {},
    });

    expect(result.data).toEqual({
      rows: [
        {
          id: 1,
          secret: 'secret 1',
          withAuthSecret: 'withAuth 1',
          anySecret: 'any 1',
          allSecret: 'all 1',
        },
        { id: 2, secret: null, withAuthSecret: null, anySecret: null, allSecret: null },
      ],
    });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'Not authorized to resolve Row.secret',
      'Not authorized to resolve Row.withAuthSecret',
      'Not authorized to resolve Row.anySecret',
      'Not authorized to resolve Row.allSecret',
    ]);
  });

  it.each([
    'fromList',
    'fromListFn',
  ])('applies the grants of the field returning a list to its items: %s', async (field) => {
    const granted = await graphql({
      schema,
      source: `{ grantedRows { ${field} } }`,
      contextValue: {},
    });
    const ungranted = await graphql({ schema, source: `{ rows { ${field} } }`, contextValue: {} });

    expect(granted.data?.grantedRows).toEqual([
      { [field]: `${field} 1` },
      { [field]: `${field} 2` },
    ]);
    expect(ungranted.data?.rows).toEqual([{ [field]: null }, { [field]: null }]);
  });

  // Each field on its own, so no other field has saved the row's grants.
  it.each([
    'secret',
    'withAuthSecret',
    'anySecret',
    'allSecret',
    'fnSecret',
    'asyncFnSecret',
  ])('saves type grants for a field whose only check reads them: %s', async (field) => {
    const result = await graphql({ schema, source: `{ rows { ${field} } }`, contextValue: {} });

    expect(result.data?.rows).toEqual([{ [field]: expect.any(String) }, { [field]: null }]);
  });

  it("does not admit a row through another row's type grants", async () => {
    const result = await graphql({ schema, source: '{ gated { id } }', contextValue: {} });

    // A field check nulls the field, a check in `isTypeOf` the object.
    expect(result.data).toEqual({
      gated: [{ id: 1 }, options.runScopesOnType ? null : { id: null }],
    });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'Not authorized to read fields for Gated',
    ]);
  });

  it('applies the grants of a field returning nested lists to its items', async () => {
    const result = await graphql({ schema, source: '{ nested { id } }', contextValue: {} });

    expect(result).toEqual({ data: { nested: [[{ id: 1 }, { id: 2 }]] } });
  });

  it("applies a nested list item's type grants to its own fields only", async () => {
    const result = await graphql({
      schema,
      source: '{ nestedRows { id secret } }',
      contextValue: {},
    });

    expect(result.data).toEqual({
      nestedRows: [
        [
          { id: 1, secret: 'secret 1' },
          { id: 2, secret: null },
        ],
      ],
    });
  });
});

describe.each([false, true])('type grants (runScopesOnType: %s)', (runScopesOnType) => {
  function createRowSchema(grantScopes: (row: Row) => MaybePromise<string[]>) {
    const loadParent = vi.fn((parent: unknown) =>
      Promise.resolve({ ...(parent as Row), loaded: true }),
    );
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({ denied: false }) },
    });
    const RowRef = builder.objectRef<Row>('Row').implement({
      runScopesOnType,
      // Returns a new object each time, which grantScopes gets.
      extensions: { pothosScopeAuthParent: loadParent },
      grantScopes,
      fields: (t) => ({
        id: t.exposeInt('id'),
        secret: t.string({
          nullable: true,
          authScopes: { $granted: 'readSecret' },
          resolve: (row) => `secret ${row.id}`,
        }),
        other: t.string({
          nullable: true,
          authScopes: { $granted: 'readSecret' },
          resolve: (row) => `other ${row.id}`,
        }),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        rows: t.field({
          type: [RowRef],
          nullable: { list: false, items: true },
          resolve: () => rows,
        }),
      }),
    });

    return { schema: builder.toSchema(), loadParent };
  }

  it.each([false, true])('runs grantScopes once per row (async: %s)', async (async) => {
    const grantScopes = vi.fn((row: Row) => {
      const scopes = row.open && row.loaded ? ['readSecret'] : [];

      return async ? Promise.resolve(scopes) : scopes;
    });
    const { schema, loadParent } = createRowSchema(grantScopes);

    const result = await graphql({
      schema,
      source: '{ rows { id secret other } }',
      contextValue: {},
    });

    expect(result.data).toEqual({
      rows: [
        { id: 1, secret: 'secret 1', other: 'other 1' },
        { id: 2, secret: null, other: null },
      ],
    });
    expect(grantScopes).toHaveBeenCalledTimes(2);
    // In `isTypeOf` only `isTypeOf` loads the parent; otherwise each field whose checks read grants.
    expect(loadParent).toHaveBeenCalledTimes(runScopesOnType ? 2 : 4);
  });

  it.each([false, true])('reports an error from grantScopes (async: %s)', async (async) => {
    const { schema } = createRowSchema(() => {
      if (async) {
        return Promise.reject(new Error('boom'));
      }

      throw new Error('boom');
    });

    const result = await graphql({ schema, source: '{ rows { id secret } }', contextValue: {} });

    // `isTypeOf` nulls the object; a field nulls itself.
    expect(result.data).toEqual({
      rows: runScopesOnType
        ? [null, null]
        : [
            { id: 1, secret: null },
            { id: 2, secret: null },
          ],
    });
    expect(result.errors?.map((error) => error.message)).toEqual(['boom', 'boom']);
  });
});

describe('Subscription type grants', () => {
  const builder = new SchemaBuilder<{ Context: { granted: boolean }; AuthScopes: {} }>({
    plugins: [ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({}), authorizeOnSubscribe: true },
  });

  builder.queryType({ fields: (t) => ({ ok: t.boolean({ resolve: () => true }) }) });
  const subscriptionGrants = vi.fn((_root: unknown, context: { granted: boolean }) =>
    context.granted ? ['subscribe'] : [],
  );
  // Counts subscribers that ran, which must only happen after their checks pass.
  const subscribed = vi.fn(async function* () {
    yield await Promise.resolve(1);
  });

  builder.subscriptionType({
    grantScopes: subscriptionGrants,
    fields: (t) => ({
      count: t.int({
        authScopes: { $granted: 'subscribe' },
        subscribe: () => subscribed(),
        resolve: (value: number) => value,
      }),
      withAuthCount: t.withAuth({ $granted: 'subscribe' }).int({
        subscribe: () => subscribed(),
        resolve: (value: number) => value,
      }),
    }),
  });

  const schema = builder.toSchema();

  it.each([
    ['count', true],
    ['count', false],
    ['withAuthCount', true],
    ['withAuthCount', false],
  ] as const)('applies to checks run when subscribing to %s (granted: %s)', async (field, granted) => {
    subscriptionGrants.mockClear();
    subscribed.mockClear();

    const result = await subscribe({
      schema,
      document: parse(`subscription { ${field} }`),
      contextValue: { granted },
    });

    if (granted) {
      const iterator = result as AsyncGenerator;

      expect((await iterator.next()).value).toEqual({ data: { [field]: 1 } });
      await iterator.return(undefined);
      // Once when subscribing, not again for the event.
      expect(subscriptionGrants).toHaveBeenCalledTimes(1);
      expect(subscribed).toHaveBeenCalledTimes(1);
    } else {
      expect((result as { errors?: { message: string }[] }).errors?.map((e) => e.message)).toEqual([
        `Not authorized to resolve Subscription.${field}`,
      ]);
      expect(subscribed).not.toHaveBeenCalled();
    }
  });
});

const swapParentPlugin =
  'scopeAuthSwapParentTestPlugin' as keyof PothosSchemaTypes.Plugins<SchemaTypes>;

// Passes the resolvers of `Row` fields a copy of their parent.
class SwapParentPlugin extends BasePlugin<SchemaTypes> {
  override wrapResolve(
    resolve: GraphQLFieldResolver<unknown, object, object>,
    fieldConfig: PothosOutputFieldConfig<SchemaTypes>,
  ): GraphQLFieldResolver<unknown, object, object> {
    return fieldConfig.parentType === 'Row'
      ? (parent, args, context, info) => resolve({ ...(parent as object) }, args, context, info)
      : resolve;
  }
}

SchemaBuilder.registerPlugin(swapParentPlugin, SwapParentPlugin as never);

describe.each([
  false,
  true,
])('a plugin listed before scope-auth replacing the parent (runScopesOnType: %s)', (runScopesOnType) => {
  const builder = new SchemaBuilder<{ Context: {}; AuthScopes: {} }>({
    plugins: [swapParentPlugin, ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({}) },
  });

  const RowRef = builder.objectRef<Row>('Row').implement({
    runScopesOnType,
    grantScopes: () => ['readSecret'],
    fields: (t) => ({
      secret: t.string({
        nullable: true,
        authScopes: { $granted: 'readSecret' },
        resolve: (row) => `secret ${row.id}`,
      }),
    }),
  });

  builder.queryType({
    fields: (t) => ({ rows: t.field({ type: [RowRef], resolve: () => rows }) }),
  });

  const schema = builder.toSchema();

  // `isTypeOf` computes grants for the value graphql passed, not the copy the fields get.
  it(runScopesOnType ? 'fails closed' : 'keeps the grants', async () => {
    const result = await graphql({ schema, source: '{ rows { secret } }', contextValue: {} });

    expect(result.data).toEqual({
      rows: runScopesOnType
        ? [{ secret: null }, { secret: null }]
        : [{ secret: 'secret 1' }, { secret: 'secret 2' }],
    });
  });
});

describe.each([
  false,
  true,
])('type grants for one value (runScopesOnType: %s)', (runScopesOnType) => {
  it('keeps the grants of each type for the same value apart', async () => {
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: {} }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({}) },
    });
    const value = { id: 1, open: true };

    const A = builder.objectRef<Row>('A').implement({
      runScopesOnType,
      grantScopes: () => ['x'],
      fields: (t) => ({
        secret: t.string({ nullable: true, authScopes: { $granted: 'x' }, resolve: () => 'a' }),
      }),
    });
    const B = builder.objectRef<Row>('B').implement({
      runScopesOnType,
      grantScopes: () => [],
      fields: (t) => ({
        secret: t.string({ nullable: true, authScopes: { $granted: 'x' }, resolve: () => 'b' }),
      }),
    });

    // Both under one root field, which type grants are also kept by.
    const Both = builder.objectRef<{}>('Both').implement({
      fields: (t) => ({
        a: t.field({ type: A, resolve: () => value }),
        b: t.field({ type: B, resolve: () => value }),
      }),
    });

    builder.queryType({ fields: (t) => ({ both: t.field({ type: Both, resolve: () => ({}) }) }) });

    const result = await graphql({
      schema: builder.toSchema(),
      source: '{ both { a { secret } b { secret } } }',
      contextValue: {},
    });

    expect(result.data).toEqual({ both: { a: { secret: 'a' }, b: { secret: null } } });
  });

  it('computes them again in each root field, as a mutation can change the object', async () => {
    const state = { published: true };
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: {} }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({}) },
    });
    const post = { id: 1, open: true };

    const Post = builder.objectRef<Row>('Post').implement({
      runScopesOnType,
      // Reads the current state, as a database-backed loader would.
      extensions: {
        pothosScopeAuthParent: (parent: unknown) => ({ ...(parent as Row), open: state.published }),
      },
      grantScopes: (row) => (row.open ? ['read'] : []),
      fields: (t) => ({
        secret: t.string({
          nullable: true,
          authScopes: { $granted: 'read' },
          resolve: () => 'secret',
        }),
      }),
    });

    builder.queryType({ fields: (t) => ({ ok: t.boolean({ resolve: () => true }) }) });
    builder.mutationType({
      fields: (t) => ({
        post: t.field({ type: Post, resolve: () => post }),
        unpublish: t.field({
          type: Post,
          resolve: () => {
            state.published = false;

            return post;
          },
        }),
      }),
    });

    const result = await graphql({
      schema: builder.toSchema(),
      source: 'mutation { post { secret } unpublish { secret } }',
      contextValue: {},
    });

    expect(result.data).toEqual({ post: { secret: 'secret' }, unpublish: { secret: null } });
  });
});

describe('runScopesOnType on the builder', () => {
  it('still checks root types, which graphql never calls isTypeOf on', async () => {
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({ denied: false }), runScopesOnType: true },
    });

    builder.queryType({
      authScopes: { denied: true },
      fields: (t) => ({ a: t.string({ nullable: true, resolve: () => 'a' }) }),
    });

    const result = await graphql({ schema: builder.toSchema(), source: '{ a }', contextValue: {} });

    expect(result.data).toEqual({ a: null });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'Not authorized to read fields for Query',
    ]);
  });
});

describe('$granted in $all', () => {
  it('still requires the rest of the map', async () => {
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({ denied: false }) },
    });

    const Item = builder.objectRef<{}>('Item').implement({
      fields: (t) => ({
        secret: t.string({
          nullable: true,
          authScopes: { $all: { $granted: 'g', $any: { denied: true } } },
          resolve: () => 'secret',
        }),
      }),
    });

    builder.queryType({
      fields: (t) => ({ item: t.field({ type: Item, grantScopes: ['g'], resolve: () => ({}) }) }),
    });

    const result = await graphql({
      schema: builder.toSchema(),
      source: '{ item { secret } }',
      contextValue: {},
    });

    expect(result.data).toEqual({ item: { secret: null } });
  });
});
