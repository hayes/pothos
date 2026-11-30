import SchemaBuilder from '@pothos/core';
import { graphql } from 'graphql';
import { vi } from 'vitest';
import { getDatamodel } from '../prisma/generated';
import ScopeAuthPlugin from '../src';
import { db } from './example/db';

interface Row {
  id: number;
  open: boolean;
}

const open = { id: 1, open: true };
const closed = { id: 2, open: false };

type Mode = 'fields' | 'object' | 'interface' | 'builder';

function createSchema(mode: Mode) {
  const counts = { interfaceGrants: 0, objectGrants: 0 };
  const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
    plugins: [ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({ denied: false }), runScopesOnType: mode === 'builder' },
  });

  const Content = builder.interfaceRef<Row>('Content').implement({
    runScopesOnType: mode === 'interface' ? true : undefined,
    resolveType: () => 'Article',
    // Admits a closed row only through a field granting `readContent`.
    authScopes: (row) => (row.open ? true : { $granted: 'readContent' }),
    grantScopes: (row) => {
      counts.interfaceGrants += 1;

      return row.open ? ['fromInterface'] : [];
    },
    fields: (t) => ({
      inheritedA: t.string({
        nullable: true,
        authScopes: { $granted: 'fromInterface' },
        resolve: (row) => `inheritedA ${row.id}`,
      }),
      inheritedB: t.string({
        nullable: true,
        authScopes: { $granted: 'fromObject' },
        resolve: (row) => `inheritedB ${row.id}`,
      }),
    }),
  });

  const Article = builder.objectRef<Row>('Article').implement({
    runScopesOnType: mode === 'object' ? true : undefined,
    interfaces: [Content],
    isTypeOf: () => true,
    grantScopes: (row) => {
      counts.objectGrants += 1;

      return row.open ? ['fromObject'] : [];
    },
    fields: (t) => ({
      id: t.exposeInt('id'),
      ownA: t.string({
        nullable: true,
        authScopes: { $granted: 'fromInterface' },
        resolve: (row) => `ownA ${row.id}`,
      }),
      ownB: t.string({
        nullable: true,
        authScopes: { $granted: 'fromObject' },
        resolve: (row) => `ownB ${row.id}`,
      }),
      noGrants: t.string({
        nullable: true,
        authScopes: { denied: false },
        resolve: () => 'noGrants',
      }),
    }),
  });

  builder.queryType({
    fields: (t) => ({
      article: t.field({ type: Article, nullable: true, resolve: () => open }),
      content: t.field({ type: Content, nullable: true, resolve: () => open }),
      contents: t.field({
        type: [Content],
        nullable: { list: false, items: true },
        resolve: () => [open, closed],
      }),
      granted: t.field({
        type: Content,
        nullable: true,
        grantScopes: ['readContent'],
        resolve: () => closed,
      }),
      ungranted: t.field({ type: Content, nullable: true, resolve: () => closed }),
    }),
  });

  return { schema: builder.toSchema(), counts };
}

// Type checks in `isTypeOf` null the object; checks in fields null the field.
const checksInIsTypeOf = (mode: Mode) => mode === 'object' || mode === 'builder';

describe.each<Mode>([
  'fields',
  'object',
  'interface',
  'builder',
])('interface grants (runScopesOnType on %s)', (mode) => {
  const { schema, counts } = createSchema(mode);

  beforeEach(() => {
    counts.interfaceGrants = 0;
    counts.objectGrants = 0;
  });

  it.each([
    '{ article { ownA } }',
    '{ article { ownA inheritedA } }',
    '{ article { inheritedA ownA } }',
    '{ content { inheritedA ... on Article { ownA } } }',
  ])("applies an interface's grants to every field of the object: %s", async (source) => {
    const result = await graphql({ schema, source, contextValue: {} });

    expect(result.errors).toBeUndefined();
  });

  it.each([
    '{ article { ownB inheritedB } }',
    '{ content { inheritedB ... on Article { ownB } } }',
  ])("applies an object's grants to its inherited fields: %s", async (source) => {
    const result = await graphql({ schema, source, contextValue: {} });

    expect(result.errors).toBeUndefined();
  });

  it("applies a list item's grants to its own fields only", async () => {
    const result = await graphql({
      schema,
      source: '{ contents { inheritedA inheritedB ... on Article { ownA ownB } } }',
      contextValue: {},
    });
    const closedRow = checksInIsTypeOf(mode)
      ? null
      : { inheritedA: null, inheritedB: null, ownA: null, ownB: null };

    expect(result.data).toEqual({
      contents: [
        { inheritedA: 'inheritedA 1', inheritedB: 'inheritedB 1', ownA: 'ownA 1', ownB: 'ownB 1' },
        closedRow,
      ],
    });
  });

  it("checks an interface's $granted against the field returning the object", async () => {
    const granted = await graphql({
      schema,
      source: '{ granted { ... on Article { id } } }',
      contextValue: {},
    });
    const ungranted = await graphql({
      schema,
      source: '{ ungranted { ... on Article { id } } }',
      contextValue: {},
    });

    expect(granted).toEqual({ data: { granted: { id: 2 } } });
    expect(ungranted.data).toEqual({
      ungranted: checksInIsTypeOf(mode) ? null : { id: null },
    });
    expect(ungranted.errors?.map((error) => error.message)).toEqual([
      'Not authorized to read fields for Content',
    ]);
  });

  it('runs each grantScopes once per object, and not for fields that cannot read grants', async () => {
    await graphql({
      schema,
      source: '{ article { ownA ownB inheritedA inheritedB } }',
      contextValue: {},
    });

    expect(counts).toEqual({ interfaceGrants: 1, objectGrants: 1 });

    counts.interfaceGrants = 0;
    counts.objectGrants = 0;

    await graphql({ schema, source: '{ article { id noGrants } }', contextValue: {} });

    // `isTypeOf` computes grants for each object it completes.
    expect(counts).toEqual(
      checksInIsTypeOf(mode)
        ? { interfaceGrants: 1, objectGrants: 1 }
        : { interfaceGrants: 0, objectGrants: 0 },
    );
  });
});

describe.each<[Mode, 'map' | 'function']>([
  ['fields', 'map'],
  ['fields', 'function'],
  ['object', 'map'],
  ['object', 'function'],
  ['interface', 'map'],
  ['interface', 'function'],
  ['builder', 'map'],
  ['builder', 'function'],
])("a type's own checks (runScopesOnType on %s, authScopes %s)", (mode, form) => {
  const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
    plugins: [ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({ denied: false }), runScopesOnType: mode === 'builder' },
  });

  const Content = builder.interfaceRef<Row>('Content').implement({
    runScopesOnType: mode === 'interface' ? true : undefined,
    resolveType: () => 'Article',
    grantScopes: () => ['fromInterface'],
    fields: (t) => ({ id: t.exposeInt('id') }),
  });

  const objectGrants = vi.fn(() => ['fromObject']);
  // A scope map has one `$granted`, so the others are nested.
  const ownGrantsMap = {
    $any: {
      $granted: 'fromObject',
      $any: { $granted: 'fromInterface' },
      $all: { $granted: 'fromQuery' },
    },
  };

  const Article = builder.objectRef<Row>('Article').implement({
    runScopesOnType: mode === 'object' ? true : undefined,
    interfaces: [Content],
    isTypeOf: () => true,
    grantScopes: objectGrants,
    authScopes: form === 'map' ? ownGrantsMap : () => ownGrantsMap,
    fields: (t) => ({
      checked: t.string({
        nullable: true,
        skipTypeScopes: true,
        authScopes: { $granted: 'fromObject' },
        resolve: () => 'checked',
      }),
      plain: t.string({ nullable: true, resolve: () => 'plain' }),
    }),
  });

  builder.queryType({
    grantScopes: () => ['fromQuery'],
    fields: (t) => ({
      article: t.field({ type: Article, nullable: true, resolve: () => open }),
    }),
  });

  const schema = builder.toSchema();

  it.each([
    ['{ article { plain } }', { plain: null }],
    ['{ article { checked plain } }', { checked: 'checked', plain: null }],
    ['{ article { plain checked } }', { plain: null, checked: 'checked' }],
  ])("type checks ignore the type's, its interfaces' and the parent's grants: %s", async (source, fields) => {
    const result = await graphql({ schema, source, contextValue: {} });

    expect(result.data).toEqual({ article: checksInIsTypeOf(mode) ? null : fields });
    expect(result.errors?.map((error) => error.message)).toEqual([
      'Not authorized to read fields for Article',
    ]);
  });

  it('does not compute grants for an object its type checks deny', async () => {
    objectGrants.mockClear();

    await graphql({ schema, source: '{ article { plain } }', contextValue: {} });

    expect(objectGrants).not.toHaveBeenCalled();
  });
});

describe.each<Mode>(['fields', 'object'])('skipInterfaceScopes (runScopesOnType on %s)', (mode) => {
  const builder = new SchemaBuilder<{ Context: {}; AuthScopes: { denied: boolean } }>({
    plugins: [ScopeAuthPlugin],
    prisma: { client: db, dmmf: getDatamodel() },
    scopeAuth: { authScopes: () => ({ denied: false }) },
  });

  const Content = builder.interfaceRef<Row>('Content').implement({
    resolveType: () => 'Article',
    authScopes: { denied: true },
    grantScopes: () => ['fromInterface'],
    fields: (t) => ({ id: t.exposeInt('id') }),
  });

  const Article = builder.objectRef<Row>('Article').implement({
    runScopesOnType: mode === 'object' ? true : undefined,
    interfaces: [Content],
    isTypeOf: () => true,
    skipInterfaceScopes: true,
    fields: (t) => ({
      own: t.string({ authScopes: { $granted: 'fromInterface' }, resolve: () => 'own' }),
    }),
  });

  builder.queryType({
    fields: (t) => ({ article: t.field({ type: Article, resolve: () => open }) }),
  });

  const schema = builder.toSchema();

  it("skips the interface's checks but keeps its grants", async () => {
    const result = await graphql({ schema, source: '{ article { id own } }', contextValue: {} });

    expect(result).toEqual({ data: { article: { id: 1, own: 'own' } } });
  });
});

describe.each<Mode>([
  'fields',
  'object',
])('interface grants for one value (runScopesOnType on %s)', (mode) => {
  it('computes them for each implementing type', async () => {
    const builder = new SchemaBuilder<{ Context: {}; AuthScopes: {} }>({
      plugins: [ScopeAuthPlugin],
      prisma: { client: db, dmmf: getDatamodel() },
      scopeAuth: { authScopes: () => ({}) },
    });

    const Content = builder.interfaceRef<Row>('Content').implement({
      resolveType: () => 'Article',
      grantScopes: (_row, _context, info) => [`read${info.parentType.name}`],
      fields: (t) => ({ id: t.exposeInt('id') }),
    });

    const implement = (name: string) =>
      builder.objectRef<Row>(name).implement({
        runScopesOnType: mode === 'object' ? true : undefined,
        interfaces: [Content],
        isTypeOf: () => true,
        fields: (t) => ({
          secret: t.string({
            nullable: true,
            authScopes: { $granted: 'readArticle' },
            resolve: () => name,
          }),
        }),
      });

    const Article = implement('Article');
    const Comment = implement('Comment');

    // Both under one root field, which type grants are also kept by.
    const Both = builder.objectRef<{}>('Both').implement({
      fields: (t) => ({
        article: t.field({ type: Article, resolve: () => open }),
        comment: t.field({ type: Comment, resolve: () => open }),
      }),
    });

    builder.queryType({ fields: (t) => ({ both: t.field({ type: Both, resolve: () => ({}) }) }) });

    const result = await graphql({
      schema: builder.toSchema(),
      source: '{ both { article { secret } comment { secret } } }',
      contextValue: {},
    });

    expect(result.data).toEqual({
      both: { article: { secret: 'Article' }, comment: { secret: null } },
    });
  });
});
