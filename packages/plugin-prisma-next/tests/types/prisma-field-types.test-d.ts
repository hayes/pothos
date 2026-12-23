// `t.prismaField` loads from `collection`, which defaults to the type's, shaped by `query`, or takes
// `resolve`, which gets the type's collection with the selection planned and returns the rows it
// reads or writes.
import SchemaBuilder from '@pothos/core';
import RelayPlugin from '@pothos/plugin-relay';
import WithInputPlugin from '@pothos/plugin-with-input';
import { all } from '@prisma/orm-sqlite/orm-client';
import type { SqliteClient } from '@prisma/orm-sqlite/runtime';
import type { GraphQLResolveInfo } from 'graphql';
import { expectTypeOf } from 'vitest';
import PrismaNextPlugin, {
  type CollectionFor,
  type PlannedRowBrand,
  type PrismaPlannedCollection,
} from '../../src';
import type { Contract } from '../fixtures/sample-contract';
import type { Contract as InheritanceContract } from '../inheritance/contract';

interface Context {
  db: SqliteClient<Contract>;
  userId: string;
}
type Types = PothosSchemaTypes.ExtendDefaultTypes<{
  PrismaContract: Contract;
  Context: Context;
}>;

const builder = new SchemaBuilder<{ PrismaContract: Contract; Context: Context }>({
  plugins: [WithInputPlugin, RelayPlugin, PrismaNextPlugin],
  relay: {},
  prisma: { client: null as never },
});
builder.prismaObject('User', { fields: (t) => ({ id: t.exposeID('id') }) });
const Post = builder.prismaObject('Post', { fields: (t) => ({ id: t.exposeID('id') }) });

builder.queryType({
  fields: (t) => ({
    // `collection` returns the collection to load from.
    me: t.prismaField({
      type: 'User',
      args: { id: t.arg.id({ required: true }) },
      collection: (root, args, ctx, info) => {
        expectTypeOf(root).toEqualTypeOf<{}>();
        expectTypeOf(args.id).toEqualTypeOf<string>();
        expectTypeOf(ctx).toEqualTypeOf<Context>();
        expectTypeOf(info).toEqualTypeOf<GraphQLResolveInfo>();
        return ctx.db.orm.User.where({ id: ctx.userId });
      },
    }),
    // `resolve` gets the model's collection with the selection planned.
    user: t.prismaField({
      type: 'User',
      nullable: true,
      args: { id: t.arg.id({ required: true }) },
      resolve: (users, root, args, ctx, info) => {
        expectTypeOf(users).toEqualTypeOf<PrismaPlannedCollection<CollectionFor<Types, 'User'>>>();
        expectTypeOf(root).toEqualTypeOf<{}>();
        expectTypeOf(args.id).toEqualTypeOf<string>();
        expectTypeOf(ctx).toEqualTypeOf<Context>();
        expectTypeOf(info).toEqualTypeOf<GraphQLResolveInfo>();
        return users.where({ id: String(args.id) }).first();
      },
    }),
    users: t.prismaField({ type: ['User'], resolve: (users) => users.all() }),
    posts: t.prismaField({ type: [Post], resolve: (posts) => posts.all() }),
    // `first()` can find no row, so the field must be nullable.
    firstUser: t.prismaField({
      type: 'User',
      nullable: false,
      // @ts-expect-error the field isn't nullable
      resolve: (users) => users.first(),
    }),
    // @ts-expect-error a list field returns a list
    oneUser: t.prismaField({ type: ['User'], resolve: (users) => users.firstOrThrow() }),
    wrongModel: t.prismaField({
      type: ['User'],
      // @ts-expect-error rows of another model
      resolve: (_users, _r, _a, ctx) => ctx.db.orm.Post.all(),
    }),
    // A list loads every row of the type's collection without options.
    allUsers: t.prismaField({ type: ['User'] }),
    // `query` shapes the type's collection, as a to-many relation's does.
    byId: t.prismaField({
      type: 'User',
      nullable: true,
      args: { id: t.arg.id({ required: true }) },
      query: (args, ctx) => {
        expectTypeOf(args.id).toEqualTypeOf<string>();
        expectTypeOf(ctx).toEqualTypeOf<Context>();
        return { where: { id: String(args.id) } };
      },
    }),
    latestPosts: t.prismaField({
      type: [Post],
      query: { where: { published: 1 }, orderBy: { createdAt: 'desc' }, limit: 10, offset: 5 },
    }),
    predicate: t.prismaField({
      type: ['Post'],
      query: () => ({ where: (post) => post.published.eq(1) }),
    }),
    // `query` shapes the rows of `collection` too.
    myPosts: t.prismaField({
      type: ['Post'],
      collection: (_root, _args, ctx) => ctx.db.orm.Post.where({ authorId: ctx.userId }),
      query: { orderBy: { createdAt: 'desc' }, limit: 5 },
    }),
    badWhere: t.prismaField({
      type: ['User'],
      // @ts-expect-error not a column of User
      query: { where: { nope: 1 } },
    }),
    badWhereCallback: t.prismaField({
      type: ['User'],
      // @ts-expect-error not a column of User
      query: () => ({ where: { nope: 1 } }),
    }),
    badOrderBy: t.prismaField({
      type: ['User'],
      // @ts-expect-error not a column of User
      query: () => ({ orderBy: { email: 'asc', nope: 'asc' } }),
    }),
    unknownOption: t.prismaField({
      type: ['User'],
      // @ts-expect-error `take` isn't a query option
      query: () => ({ limit: 1, take: 1 }),
    }),
  }),
});

builder.mutationType({
  fields: (t) => ({
    createUser: t.prismaField({
      type: 'User',
      args: { email: t.arg.string({ required: true }) },
      resolve: (users, _root, args) =>
        users.create({ id: 'u', firstName: 'A', lastName: 'B', email: args.email }),
    }),
    createUsers: t.prismaField({
      type: ['User'],
      resolve: (users) => users.createAll([{ id: 'u', firstName: 'A', lastName: 'B', email: 'e' }]),
    }),
    renameUser: t.prismaField({
      type: 'User',
      nullable: true,
      resolve: (users) => users.where({ id: 'u' }).updateFirst({ firstName: 'C' }),
    }),
    upsertUser: t.prismaField({
      type: 'User',
      resolve: (users) =>
        users.upsert({
          create: { id: 'u', firstName: 'A', lastName: 'B', email: 'e' },
          update: { firstName: 'A' },
        }),
    }),
    deleteUser: t.prismaField({
      type: 'User',
      nullable: true,
      resolve: (users) => users.where({ id: 'u' }).deleteFirst(),
    }),
    // A row the ORM writes without the planned collection lacks the planned-row brand.
    unplanned: t.prismaField({
      type: 'User',
      // @ts-expect-error the rows must come from the planned collection
      resolve: (_users, _root, _args, ctx) =>
        ctx.db.orm.User.create({ id: 'u', firstName: 'A', lastName: 'B', email: 'e' }),
    }),
    // @ts-expect-error `collection` and `resolve` can't both be set
    both: t.prismaField({
      type: 'User',
      collection: (_root, _args, ctx) => ctx.db.orm.User,
      resolve: (users) => users.firstOrThrow(),
    }),
    // @ts-expect-error a single-row field needs `collection`, `query` or `resolve`
    neither: t.prismaField({ type: 'User' }),
    // @ts-expect-error an undefined option sets nothing
    undefinedQuery: t.prismaField({ type: 'User', query: undefined }),
    // @ts-expect-error `query` and `resolve` can't both be set
    queryAndResolve: t.prismaField({
      type: 'User',
      query: { where: { id: 'u' } },
      resolve: (users) => users.firstOrThrow(),
    }),
    withInputQuery: t.prismaFieldWithInput({
      type: 'User',
      nullable: true,
      input: { id: t.input.id({ required: true }) },
      collection: (_root, args, ctx) => {
        expectTypeOf(args.input.id).toEqualTypeOf<string>();
        return ctx.db.orm.User.where({ id: String(args.input.id) });
      },
    }),
    withInputResolve: t.prismaFieldWithInput({
      type: 'User',
      nullable: true,
      input: { firstName: t.input.string({ required: true }) },
      resolve: (users, _root, args, ctx) => {
        expectTypeOf(args.input.firstName).toEqualTypeOf<string>();
        return users.where({ id: ctx.userId }).updateFirst({ firstName: args.input.firstName });
      },
    }),
    // @ts-expect-error `collection` and `resolve` can't both be set
    withInputBoth: t.prismaFieldWithInput({
      type: 'User',
      input: { id: t.input.id({ required: true }) },
      collection: (_root, _args, ctx) => ctx.db.orm.User,
      resolve: (users) => users.firstOrThrow(),
    }),
  }),
});

// A variant type's `resolve` gets the base's collection narrowed to the variant.
const inheritance = new SchemaBuilder<{ PrismaContract: InheritanceContract }>({
  plugins: [RelayPlugin, PrismaNextPlugin],
  relay: {},
  prisma: { client: null as never },
});
const task = inheritance.prismaInterface('Task', { fields: (t) => ({ id: t.exposeID('id') }) });
inheritance.prismaObject('Bug', { interfaces: [task], fields: (t) => ({ id: t.exposeID('id') }) });
inheritance.prismaObject('Feature', {
  interfaces: [task],
  fields: (t) => ({ id: t.exposeID('id') }),
});
// A relation to a variant is filtered and ordered by the variant's columns and its base's.
inheritance.prismaObject('User', {
  fields: (t) => ({
    ownAndBase: t.relation('championed', {
      query: { where: { title: 'x', priority: 5 }, orderBy: { title: 'asc', priority: 'desc' } },
    }),
    ownAndBaseCallbacks: t.relation('championed', {
      query: {
        where: (feature, { fns }) => fns.and(feature.title.eq('x'), feature.priority.gt(1)),
        orderBy: [(feature) => feature.title.asc(), (feature) => feature.priority.desc()],
      },
    }),
    ownAndBasePage: t.relatedConnection('championed', {
      query: { where: (feature) => feature.owner.some(), orderBy: { title: 'asc' } },
    }),
    ownAndBaseCount: t.relationCount('championed', {
      query: { where: (feature) => feature.title.eq('x') },
    }),
    ownAndBaseAggregate: t.string({
      nullable: true,
      select: {
        championed: (features) => ({
          top: features.where((feature) => feature.title.eq('x')).max('priority'),
          lastTitle: features.max('title'),
        }),
      },
      resolve: (user) => {
        expectTypeOf(user.top).toEqualTypeOf<number | null>();
        return user.lastTitle;
      },
    }),
    otherWhere: t.relation('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: { where: { severity: 'high' } },
    }),
    otherPredicate: t.relation('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: { where: (feature) => feature.severity.eq('high') },
    }),
    otherOrder: t.relation('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: { orderBy: { severity: 'asc' } },
    }),
    otherCount: t.relationCount('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: { where: { severity: 'high' } },
    }),
    highReviews: t.relation('reviews', { query: { where: { severity: 'high' } } }),
    highReviewCount: t.relationCount('reviews', { query: { where: { severity: 'high' } } }),
    highReviewPage: t.relatedConnection('reviews', { query: { where: { severity: 'high' } } }),
  }),
});
// So is a relation narrowed to a variant by `type`.
inheritance.prismaObjectFields('User', (t) => ({
  highBugs: t.relation('tasks', {
    type: 'Bug',
    query: { where: (bug) => bug.severity.eq('high'), orderBy: { severity: 'asc' } },
  }),
  titledBugs: t.relation('tasks', { type: 'Bug', query: { where: { title: 'x' } } }),
  bugsByArgs: t.relation('tasks', {
    type: 'Bug',
    args: { severity: t.arg.string({ required: true }) },
    query: (args) => ({ where: (bug) => bug.severity.eq(args.severity) }),
  }),
  refinedBugs: t.relation('tasks', {
    type: 'Bug',
    // @ts-expect-error a query callback returns a query, not a refinement of the collection
    query: () => (bugs) => bugs.where((bug) => bug.severity.eq('high')),
  }),
  shorthandBugs: t.relation('tasks', { type: 'Bug', query: { where: { severity: 'high' } } }),
  // @ts-expect-error `priority` is a column of another variant
  featureWhere: t.relation('tasks', { type: 'Bug', query: { where: { priority: 1 } } }),
  // @ts-expect-error `priority` is a column of another variant
  featureOrder: t.relation('tasks', { type: 'Bug', query: { orderBy: { priority: 'asc' } } }),
  bugPage: t.relatedConnection('tasks', {
    type: 'Bug',
    query: { where: (bug) => bug.severity.eq('high'), orderBy: { severity: 'asc' } },
  }),
  shorthandBugPage: t.relatedConnection('tasks', {
    type: 'Bug',
    query: { where: { severity: 'high' } },
  }),
  taskWhere: t.relation('tasks', {
    // @ts-expect-error `severity` is a column of a variant
    query: { where: { severity: 'high' } },
  }),
  taskOrder: t.relation('tasks', {
    // @ts-expect-error `severity` is a column of a variant
    query: { orderBy: { severity: 'asc' } },
  }),
  // @ts-expect-error not a model of the relation's hierarchy
  notTasks: t.relation('tasks', { type: 'User' }),
}));
inheritance.queryType({
  fields: (t) => ({
    bugs: t.prismaField({
      type: ['Bug'],
      resolve: async (bugs) => {
        const bug = await bugs.firstOrThrow();
        expectTypeOf(bug.type).toEqualTypeOf<'bug'>();
        expectTypeOf(bug.severity).toEqualTypeOf<string>();
        expectTypeOf(bug).toExtend<PlannedRowBrand<'Bug'>>();
        return bugs.all();
      },
    }),
    tasks: t.prismaField({ type: ['Task'], resolve: (tasks) => tasks.all() }),
    allBugs: t.prismaField({ type: ['Bug'] }),
    // A variant's rows are filtered by its own columns and its base's.
    highBugs: t.prismaField({
      type: ['Bug'],
      query: { where: (bug) => bug.severity.eq('high') },
    }),
    titledBugs: t.prismaField({ type: ['Bug'], query: { where: { title: 'x' } } }),
    shorthandBugs: t.prismaField({ type: ['Bug'], query: { where: { severity: 'high' } } }),
    // @ts-expect-error `priority` is a column of another variant
    featureBugs: t.prismaField({ type: ['Bug'], query: { where: { priority: 1 } } }),
    bugPage: t.prismaConnection({
      type: 'Bug',
      query: { where: { severity: 'high', title: 'x' } },
    }),
    highBugPage: t.prismaConnection({
      type: 'Bug',
      query: { where: (bug) => bug.severity.eq('high') },
    }),
    // @ts-expect-error rows of another variant
    features: t.prismaField({ type: ['Feature'], resolve: (_bugs) => bugRows }),
  }),
});
// Narrowing to a variant isn't a filter: Prisma refuses to write every row of one.
inheritance.mutationType({
  fields: (t) => ({
    // @ts-expect-error `updateAll` needs a `where`
    updateAll: t.prismaField({ type: ['Bug'], resolve: (bugs) => bugs.updateAll({ title: 'x' }) }),
    updateFirst: t.prismaField({
      type: 'Bug',
      nullable: true,
      // @ts-expect-error `updateFirst` needs a `where`
      resolve: (bugs) => bugs.updateFirst({ title: 'x' }),
    }),
    // @ts-expect-error `deleteFirst` needs a `where`
    deleteFirst: t.prismaField({ type: 'Bug', nullable: true, resolve: (b) => b.deleteFirst() }),
    updateFiltered: t.prismaField({
      type: ['Bug'],
      resolve: (bugs) => bugs.where({ id: 't1' }).updateAll({ title: 'x' }),
    }),
    updateEvery: t.prismaField({
      type: ['Bug'],
      resolve: (bugs) => bugs.where(all()).updateAll({ title: 'x' }),
    }),
    updateFirstFiltered: t.prismaField({
      type: 'Bug',
      nullable: true,
      resolve: (bugs) => bugs.where({ id: 't1' }).updateFirst({ severity: 'low' }),
    }),
    deleteFirstFiltered: t.prismaField({
      type: 'Bug',
      nullable: true,
      resolve: (bugs) => bugs.where((bug) => bug.severity.eq('low')).deleteFirst(),
    }),
  }),
});
declare const bugRows: Promise<{ id: string; type: 'bug' }[] & PlannedRowBrand<'Bug'>[]>;

// A shorthand `where` can't hold what the ORM throws for: a column the rows don't have, or a value
// that can be undefined.
const dynamicColumn = 'title' as string;
inheritance.queryFields((t) => ({
  whereAccepted: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => ({
      where: { title: args.title, severity: 'high', ...(args.s ? { ownerId: args.s } : {}) },
    }),
  }),
  whereNull: t.prismaField({ type: ['Bug'], query: { where: { title: null } } }),
  whereNullish: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => ({ where: { title: args.s ?? null } }),
  }),
  whereBranches: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => ({ where: args.s ? { title: args.s } : { severity: 'high' } }),
  }),
  whereOmitted: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => ({ where: args.s ? { title: args.s } : undefined, limit: 1 }),
  }),
  whereLiterals: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => (args.s ? { where: { title: args.s } } : { limit: 1 }),
  }),
  whereReturns: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => {
      if (!args.s) {
        return undefined;
      }
      return { where: { title: args.s } };
    },
  }),
  whereComputed: t.prismaField({ type: ['Bug'], query: { where: { [dynamicColumn]: 'x' } } }),
  whereAny: t.prismaField({ type: ['Bug'], query: { where: { title: JSON.parse('null') } } }),
  wherePredicate: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => ({
      where: (bug, { fns }) => fns.and(bug.title.eq(args.title), bug.severity.eq('high')),
    }),
  }),
  pageAccepted: t.prismaConnection({
    type: 'Bug',
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    query: (args) => ({ where: { severity: 'high', ...(args.s ? { title: args.s } : {}) } }),
  }),
  // @ts-expect-error `priority` is a column of another variant
  mixed: t.prismaField({ type: ['Bug'], query: { where: { severity: 'x', priority: 1 } } }),
  mixedCallback: t.prismaField({
    type: ['Bug'],
    // @ts-expect-error `priority` is a column of another variant
    query: () => ({ where: { severity: 'x', priority: 1 } }),
  }),
  mixedBranch: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    // @ts-expect-error `priority` is a column of another variant
    query: (args) => ({ where: args.s ? { title: 'x' } : { severity: 'x', priority: 1 } }),
  }),
  mixedPage: t.prismaConnection({
    type: 'Bug',
    // @ts-expect-error `priority` is a column of another variant
    query: { where: { severity: 'x', priority: 1 } },
  }),
  mixedPageCallback: t.prismaConnection({
    type: 'Bug',
    // @ts-expect-error `priority` is a column of another variant
    query: () => ({ where: { severity: 'x', priority: 1 } }),
  }),
  undefinedValue: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    // @ts-expect-error `args.s` can be undefined
    query: (args) => ({ where: { title: args.s } }),
  }),
  undefinedBranch: t.prismaField({
    type: ['Bug'],
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    // @ts-expect-error `args.s` can be undefined
    query: (args) => ({ where: args.title ? { title: args.s } : { severity: 'high' } }),
  }),
  undefinedPage: t.prismaConnection({
    type: 'Bug',
    args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
    // @ts-expect-error `args.s` can be undefined
    query: (args) => ({ where: { severity: 'high', title: args.s } }),
  }),
}));
inheritance.prismaObject('User', {
  variant: 'WhereChecks',
  fields: (t) => ({
    accepted: t.relation('championed', {
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      query: (args) => ({
        where: { priority: 5, ...(args.s ? { title: args.s } : {}) },
        orderBy: { title: 'asc' },
      }),
    }),
    acceptedCount: t.relationCount('championed', {
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      query: (args) => ({ where: args.s ? { title: args.s } : { priority: 5 } }),
    }),
    acceptedPage: t.relatedConnection('championed', {
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      query: (args) => ({ where: { title: args.s ?? null } }),
    }),
    // @ts-expect-error `severity` is a column of another variant
    mixed: t.relation('championed', { query: { where: { title: 'x', severity: 'x' } } }),
    mixedCallback: t.relation('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: () => ({ where: { title: 'x', severity: 'x' } }),
    }),
    mixedCount: t.relationCount('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: { where: { title: 'x', severity: 'x' } },
    }),
    mixedCountCallback: t.relationCount('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: () => ({ where: { title: 'x', severity: 'x' } }),
    }),
    mixedPage: t.relatedConnection('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: { where: { title: 'x', severity: 'x' } },
    }),
    mixedPageCallback: t.relatedConnection('championed', {
      // @ts-expect-error `severity` is a column of another variant
      query: () => ({ where: { title: 'x', severity: 'x' } }),
    }),
    undefinedValue: t.relation('championed', {
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      // @ts-expect-error `args.s` can be undefined
      query: (args) => ({ where: { title: args.s } }),
    }),
    undefinedCount: t.relationCount('championed', {
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      // @ts-expect-error `args.s` can be undefined
      query: (args) => ({ where: { title: args.s } }),
    }),
    undefinedPage: t.relatedConnection('championed', {
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      // @ts-expect-error `args.s` can be undefined
      query: (args) => ({ where: { title: args.s } }),
    }),
    entryAccepted: t.int({
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      select: (args) => ({
        championed: { where: { priority: 5, ...(args.s ? { title: args.s } : {}) } },
      }),
      resolve: (user) => user.championed.length,
    }),
    entryUndefined: t.int({
      args: { s: t.arg.string(), title: t.arg.string({ required: true }) },
      // @ts-expect-error `args.s` can be undefined
      select: (args) => ({ championed: { where: { title: args.s } } }),
      resolve: () => 0,
    }),
  }),
});
