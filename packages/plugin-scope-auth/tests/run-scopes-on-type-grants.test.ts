import SchemaBuilder from '@pothos/core';
import { graphql } from 'graphql';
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
