import SchemaBuilder from '@pothos/core';
import { graphql } from 'graphql';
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
  const Row = builder.objectRef<Row>('Row').implement({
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
      rows: t.field({ type: [Row], resolve: () => rows }),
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
        type: t.listRef(t.listRef(Row)),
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
      source: '{ rows { id secret } }',
      contextValue: {},
    });

    expect(result.data).toEqual({
      rows: [
        { id: 1, secret: 'secret 1' },
        { id: 2, secret: null },
      ],
    });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'Not authorized to resolve Row.secret',
    ]);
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

describe('type grants computed in isTypeOf', () => {
  it.each([
    false,
    true,
  ])('runs grantScopes once per row, and fields do not reload the parent (async: %s)', async (async) => {
    const grantScopes = vi.fn((row: Row) => {
      const scopes = row.open ? ['readSecret'] : [];

      return async ? Promise.resolve(scopes) : scopes;
    });
    const loadParent = vi.fn((parent: unknown) => Promise.resolve({ ...(parent as Row) }));
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({ denied: false }) },
    });
    const Row = builder.objectRef<Row>('Row').implement({
      runScopesOnType: true,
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
      fields: (t) => ({ rows: t.field({ type: [Row], resolve: () => rows }) }),
    });

    const result = await graphql({
      schema: builder.toSchema(),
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
    expect(loadParent).toHaveBeenCalledTimes(2);
  });
});
