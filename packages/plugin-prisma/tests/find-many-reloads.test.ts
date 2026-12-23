import SchemaBuilder from '@pothos/core';
import RelayPlugin from '@pothos/plugin-relay';
import { execute } from '@pothos/test-utils';
import { gql } from 'graphql-tag';
import PrismaPlugin, { type PrismaTypesFromClient } from '../src';
import { prisma, queries } from './example/builder';
import { getDatamodel } from './generated.js';

interface Query {
  action: string;
  model: string;
  args: { where?: unknown; select?: {}; include?: {} };
}

// A filter Prisma can't batch `findUnique` calls with, on both operations that reload rows.
const visible = { id: { in: [1, 2, 3, 4, 5] } };
const scoped = prisma.$extends({
  query: {
    user: {
      findMany: ({ args, query }) =>
        query({ ...args, where: { AND: [args.where ?? {}, visible] } }),
      findUniqueOrThrow: ({ args, query }) =>
        query({ ...args, where: { ...args.where, AND: [visible] } }),
    },
  },
}) as unknown as typeof prisma;

function createSchema(batchReloadsWithFindMany: boolean | undefined, client = scoped) {
  const builder = new SchemaBuilder<{
    PrismaTypes: PrismaTypesFromClient<typeof prisma>;
  }>({
    plugins: [PrismaPlugin, RelayPlugin],
    prisma: { client, dmmf: getDatamodel(), batchReloadsWithFindMany },
  });

  builder.prismaObject('Post', { fields: (t) => ({ id: t.exposeID('id') }) });

  const User = builder.prismaObject('User', {
    fields: (t) => ({
      id: t.exposeID('id'),
      postIds: t.idList({
        args: { published: t.arg.boolean({ required: true }) },
        select: (args) => ({
          posts: {
            select: { id: true },
            where: { published: args.published },
            orderBy: { id: 'asc' },
            take: 2,
          },
        }),
        resolve: (user) => user.posts.map((post) => post.id),
      }),
      posts: t.relatedConnection('posts', {
        cursor: 'id',
        totalCount: true,
        args: { published: t.arg.boolean({ required: true }) },
        query: (args) => ({ where: { published: args.published } }),
        resolve: (query, user) =>
          prisma.post.findMany({ ...query, where: { authorId: user.id } } as never),
      }),
    }),
  });

  const EmailUser = builder.prismaNode('User', {
    variant: 'EmailUser',
    id: { field: 'email' },
    select: { name: true },
    fields: (t) => ({
      postCount: t.int({
        select: { posts: { select: { id: true } } },
        resolve: (user) => user.posts.length,
      }),
    }),
  });

  const CustomUser = builder.prismaObject('User', {
    variant: 'CustomUser',
    findUnique: (user) => ({ id: user.id }),
    fields: (t) => ({
      postCount: t.int({
        select: { posts: { select: { id: true } } },
        resolve: (user) => user.posts.length,
      }),
    }),
  });

  const DatedPost = builder.prismaNode('Post', {
    variant: 'DatedPost',
    id: { field: 'createdAt' },
    fields: (t) => ({ author: t.relation('author') }),
  });

  const BigIntPost = builder.prismaNode('Post', {
    variant: 'BigIntPost',
    id: { field: 'bigIntId' },
    fields: (t) => ({ author: t.relation('author') }),
  });

  const Follow = builder.prismaObject('Follow', {
    fields: (t) => ({
      fromId: t.exposeInt('fromId'),
      toId: t.exposeInt('toId'),
      to: t.relation('to'),
    }),
  });

  // One post per author, so a row matched to the wrong parent has the wrong author.
  const firstPosts = () =>
    prisma.post.findMany({ distinct: ['authorId'], orderBy: { id: 'asc' }, take: 5 });

  const users = (ids: (number | null | undefined)[]) => ids.map((id) => ({ id })) as never;

  builder.queryType({
    fields: (t) => ({
      planned: t.prismaField({
        type: [User],
        resolve: (query) => scoped.user.findMany({ ...query, orderBy: { id: 'asc' } }),
      }),
      rows: t.field({
        type: [User],
        nullable: { list: false, items: true },
        args: { ids: t.arg.intList({ required: true }) },
        resolve: (_, { ids }) => users(ids),
      }),
      withoutKey: t.field({
        type: [User],
        nullable: { list: false, items: true },
        resolve: () => users([1, undefined, null, 2]),
      }),
      emailUsers: t.field({
        type: [EmailUser],
        resolve: () => prisma.user.findMany({ where: visible, orderBy: { id: 'asc' } }),
      }),
      customUsers: t.field({
        type: [CustomUser],
        resolve: () => prisma.user.findMany({ where: visible, orderBy: { id: 'asc' } }),
      }),
      datedPosts: t.field({
        type: [DatedPost],
        resolve: () => firstPosts(),
      }),
      bigIntPosts: t.field({
        type: [BigIntPost],
        resolve: () => firstPosts(),
      }),
      manyFollows: t.field({
        type: [Follow],
        // Two parameters per row, which is more than one query can have.
        resolve: () =>
          prisma.follow.findMany({ orderBy: [{ fromId: 'asc' }, { toId: 'asc' }], take: 600 }),
      }),
      follows: t.field({
        type: [Follow],
        resolve: () =>
          prisma.follow.findMany({ orderBy: [{ fromId: 'asc' }, { toId: 'asc' }], take: 5 }),
      }),
    }),
  });

  return builder.toSchema();
}

const schema = createSchema(true);
const defaultSchema = createSchema(undefined);

async function run(document: string, target = schema) {
  queries.length = 0;
  const result = await execute({ schema: target, document: gql(document), contextValue: {} });

  return { result, ran: [...queries] as Query[] };
}

const actions = (ran: Query[], model: string) =>
  ran.filter((query) => query.model === model).map((query) => query.action);

/** The same data as without the option. */
async function expectSameData(document: string) {
  const { result, ran } = await run(document);
  const { result: expected } = await run(document, defaultSchema);

  expect(expected.errors).toBeUndefined();
  expect(result).toEqual(expected);

  return ran;
}

describe('batchReloadsWithFindMany', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('is off by default', async () => {
    const { ran } = await run(
      '{ planned { a: postIds(published: true) b: postIds(published: false) } }',
      defaultSchema,
    );

    expect(actions(ran, 'User')).toEqual(['findMany', ...Array(5).fill('findUniqueOrThrow')]);
  });

  it('loads each conflicting alias with one query', async () => {
    const ran = await expectSameData(
      '{ planned { id a: postIds(published: true) b: postIds(published: false) } }',
    );

    expect(actions(ran, 'User')).toEqual(['findMany', 'findMany']);
    expect(ran[1].args.where).toEqual({ id: { in: [1, 2, 3, 4, 5] } });
  });

  it('queries a repeated row once', async () => {
    const { result, ran } = await run('{ rows(ids: [1, 2, 1]) { postIds(published: true) } }');
    const rows = (result.data as { rows: unknown[] }).rows;

    expect(result.errors).toBeUndefined();
    expect(rows[2]).toEqual(rows[0]);
    expect(rows[1]).not.toEqual(rows[0]);
    expect(ran.map((query) => query.args.where)).toEqual([{ id: { in: [1, 2] } }]);
  });

  it('matches the rows of a prismaNode by its id field', async () => {
    const ran = await expectSameData('{ emailUsers { postCount } }');

    expect(actions(ran, 'User')).toEqual(['findMany', 'findMany']);
    expect(ran[1].args.where).toEqual({ email: { in: expect.any(Array) } });
  });

  it.each([
    ['datedPosts', 'createdAt'],
    ['bigIntPosts', 'bigIntId'],
  ])('matches the rows of %s by %s', async (field, key) => {
    const ran = await expectSameData(`{ ${field} { author { id } } }`);

    expect(actions(ran, 'Post')).toEqual(['findMany', 'findMany']);
    expect(ran[1].args.where).toEqual({ [key]: { in: expect.any(Array) } });
  });

  it('matches rows by a compound key', async () => {
    const ran = await expectSameData('{ follows { fromId toId to { id } } }');

    expect(actions(ran, 'Follow')).toEqual(['findMany', 'findMany']);
    expect(ran[1].args.where).toEqual({
      OR: Array(5).fill({
        fromId: { equals: expect.any(Number) },
        toId: { equals: expect.any(Number) },
      }),
    });
  });

  it('starts another batch when one is full', async () => {
    const { result, ran } = await run('{ manyFollows { toId to { id } again: to { id } } }');
    const rows = (result.data as { manyFollows: { toId: number }[] }).manyFollows;

    expect(result.errors).toBeUndefined();
    expect(rows).toHaveLength(600);
    expect(rows).toEqual(
      rows.map(({ toId }) => ({ toId, to: { id: String(toId) }, again: { id: String(toId) } })),
    );

    const batches = ran.filter((query) => query.model === 'Follow').slice(1);
    expect(batches.map(({ args }) => (args.where as { OR: unknown[] }).OR.length)).toEqual([
      450, 150,
    ]);
  });

  it('leaves room for the parameters of a filter that is added', async () => {
    // Prisma can't split the ids into several queries beside a `not`.
    const filtered = prisma.$extends({
      query: {
        user: {
          findMany: ({ args, query }) =>
            query({ ...args, where: { ...args.where, email: { not: '' } } }),
        },
      },
    }) as unknown as typeof prisma;
    const ids = Array.from({ length: 1200 }, (_, i) => i + 1);
    const { result, ran } = await run(
      `{ rows(ids: [${ids}]) { postIds(published: true) } }`,
      createSchema(true, filtered),
    );

    expect(actions(ran, 'User')).toEqual(['findMany', 'findMany']);
    // The rest of the ids have no user.
    expect(result.errors).toHaveLength(1200 - (await prisma.user.count()));
  });

  it('fails only the totalCount of a row that is filtered out', async () => {
    const { result, ran } = await run(
      '{ rows(ids: [1, 6]) { posts(published: true) { totalCount } } }',
    );

    expect(actions(ran, 'User')).toEqual(['findMany']);
    expect(result.errors?.map(({ message, path }) => [message, path?.slice(0, 2)])).toEqual([
      ['Unexpected error.', ['rows', 1]],
    ]);
  });

  it('uses findUnique for a type that defines it', async () => {
    const ran = await expectSameData('{ customUsers { postCount } }');

    expect(actions(ran, 'User')).toEqual(['findMany', ...Array(5).fill('findUniqueOrThrow')]);
  });

  it('batches totalCount for connections with a custom resolve', async () => {
    const ran = await expectSameData(`{
      rows(ids: [1, 2, 3]) {
        a: posts(published: true) { totalCount }
        b: posts(published: false) { totalCount }
      }
    }`);

    expect(actions(ran, 'User')).toEqual(['findMany', 'findMany']);
  });

  it('fails only the rows that are filtered out', async () => {
    const { result, ran } = await run('{ rows(ids: [1, 6, 2]) { postIds(published: true) } }');

    expect(actions(ran, 'User')).toEqual(['findMany']);
    expect(result.errors?.map(({ message, path }) => ({ message, path }))).toEqual([
      { message: 'Unexpected error.', path: ['rows', 1, 'postIds'] },
    ]);
    expect(result.errors?.[0].originalError?.cause).toMatchObject({
      message: 'Unable to load User: no row matches ["6"]',
    });
  });

  it('fails every row of a batch when the query throws', async () => {
    const failing = prisma.$extends({
      query: { user: { findMany: () => Promise.reject(new Error('query failed')) } },
    }) as unknown as typeof prisma;
    const { result } = await run(
      '{ rows(ids: [1, 2]) { postIds(published: true) } }',
      createSchema(true, failing),
    );

    expect(result.errors?.map(({ message, path }) => ({ message, path }))).toEqual([
      { message: 'query failed', path: ['rows', 0, 'postIds'] },
      { message: 'query failed', path: ['rows', 1, 'postIds'] },
    ]);
  });

  it('fails only the batch whose query throws', async () => {
    let calls = 0;
    const failing = prisma.$extends({
      query: {
        follow: {
          findMany: ({ args, query }) => {
            calls += 1;

            return calls === 1 ? Promise.reject(new Error('query failed')) : query(args);
          },
        },
      },
    }) as unknown as typeof prisma;
    const { result } = await run('{ manyFollows { to { id } } }', createSchema(true, failing));

    expect(result.errors?.map(({ path }) => path?.[1])).toEqual(
      Array.from({ length: 450 }, (_, i) => i),
    );
  });

  it('never queries for a row without a key', async () => {
    const { result, ran } = await run('{ withoutKey { postIds(published: true) } }');

    expect(ran.map((query) => query.args.where)).toEqual([{ id: { in: [1, 2] } }]);
    expect(result.errors?.map(({ message, path }) => ({ message, path }))).toEqual([
      { message: 'Unexpected error.', path: ['withoutKey', 1, 'postIds'] },
      { message: 'Unexpected error.', path: ['withoutKey', 2, 'postIds'] },
    ]);
  });
});
