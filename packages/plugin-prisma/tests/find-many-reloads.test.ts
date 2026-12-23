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

// A filter Prisma can't batch `findUnique` calls with, on every operation the plugin uses.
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

function createSchema(batchReloadsWithFindMany: boolean | undefined) {
  const builder = new SchemaBuilder<{
    PrismaTypes: PrismaTypesFromClient<typeof prisma>;
  }>({
    plugins: [PrismaPlugin, RelayPlugin],
    prisma: { client: scoped, dmmf: getDatamodel(), batchReloadsWithFindMany },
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

  // Selects only its name, so the loader has to add the key it matches rows by.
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

  const users = (ids: (number | undefined)[]) => ids.map((id) => ({ id })) as never;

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
        resolve: () => users([1, undefined, 2]),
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
        resolve: () => prisma.post.findMany({ orderBy: { id: 'asc' }, take: 5 }),
      }),
      bigIntPosts: t.field({
        type: [BigIntPost],
        resolve: () => prisma.post.findMany({ orderBy: { id: 'asc' }, take: 5 }),
      }),
      manyFollows: t.field({
        type: [Follow],
        nullable: { list: false, items: true },
        // One stored row, last, after more keys than a query can have parameters for.
        resolve: async () => [
          ...Array.from({ length: 600 }, (_, i) => ({ fromId: -1 - i, toId: 1 })),
          await prisma.follow.findFirstOrThrow(),
        ],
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

  it('matches rows by a unique field the type does not select', async () => {
    const ran = await expectSameData('{ emailUsers { postCount } }');

    expect(actions(ran, 'User')).toEqual(['findMany', 'findMany']);
    expect(ran[1].args.select).toMatchObject({ email: true });
  });

  it.each(['datedPosts', 'bigIntPosts'])('matches rows by the key of %s', async (field) => {
    const ran = await expectSameData(`{ ${field} { author { id } } }`);

    expect(actions(ran, 'Post')).toEqual(['findMany', 'findMany']);
  });

  it('matches rows by a compound key', async () => {
    const ran = await expectSameData('{ follows { fromId toId to { id } } }');

    expect(actions(ran, 'Follow')).toEqual(['findMany', 'findMany']);
    expect(ran[1].args.where).toMatchObject({
      OR: expect.arrayContaining([
        { fromId: { equals: expect.any(Number) }, toId: { equals: expect.any(Number) } },
      ]),
    });
  });

  it('splits a large batch of compound keys', async () => {
    const { result, ran } = await run('{ manyFollows { to { id } } }');
    const rows = (result.data as { manyFollows: unknown[] }).manyFollows;

    expect(rows.at(-1)).toEqual({ to: { id: expect.any(String) } });
    expect(result.errors).toHaveLength(600);
    expect(result.errors?.[0].originalError?.cause).toMatchObject({
      message: 'Unable to load Follow: no row matches ["-1","1"]',
    });
    expect(actions(ran, 'Follow')).toEqual(['findFirstOrThrow', 'findMany', 'findMany']);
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
  });

  it('never queries for a row without a key', async () => {
    const { result, ran } = await run('{ withoutKey { postIds(published: true) } }');

    expect(ran.map((query) => query.args.where)).toEqual([{ id: { in: [1, 2] } }]);
    expect(result.errors?.map(({ message, path }) => ({ message, path }))).toEqual([
      { message: 'Unexpected error.', path: ['withoutKey', 1, 'postIds'] },
    ]);
  });
});
