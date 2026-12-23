import { readFileSync } from 'node:fs';
import SchemaBuilder, { PothosSchemaError } from '@pothos/core';
import ErrorsPlugin from '@pothos/plugin-errors';
import RelayPlugin from '@pothos/plugin-relay';
import { all } from '@prisma/orm-sqlite/orm-client';
import { contractFromJson } from '@prisma/orm-sqlite/static';
import { GraphQLError, printSchema } from 'graphql';
import { describe, expect, it } from 'vitest';
import PrismaNextPlugin, { collectionFromInfo, prismaConnectionHelpers } from '../src';
import { getPluginConfig } from '../src/utils/config';
import { buildConnectionPage, connectionOrder } from '../src/utils/cursors';
import { detailOf } from './fixtures/errors';
import { loadContract, run, useDatabase } from './fixtures/helpers';
import type { Contract } from './inheritance/contract';

const contract = loadContract<Contract>(new URL('./inheritance/contract.json', import.meta.url));
const sql = `
  CREATE TABLE user (id TEXT PRIMARY KEY, email TEXT NOT NULL UNIQUE);
  CREATE TABLE task (id TEXT PRIMARY KEY, title TEXT NOT NULL, type TEXT NOT NULL, ownerId TEXT NOT NULL, severity TEXT, reviewerId TEXT);
  CREATE TABLE feature (id TEXT PRIMARY KEY REFERENCES task(id), priority INT NOT NULL, code TEXT UNIQUE, championId TEXT);
  INSERT INTO user VALUES ('u1', 'a@example.com');
  -- The feature row carries a reviewerId only Bug maps, so a relation to Bug must filter it out.
  INSERT INTO task VALUES ('t1', 'bug1', 'bug', 'u1', 'high', 'u1'), ('t2', 'feat1', 'feature', 'u1', NULL, 'u1');
  INSERT INTO feature VALUES ('t2', 5, 'f2', 'u1');
  CREATE TABLE note (id TEXT PRIMARY KEY, taskId TEXT NOT NULL, featureCode TEXT);
  INSERT INTO note VALUES ('n1', 't1', NULL), ('n2', 't2', 'f2');
`;
const db = useDatabase(contract, sql);

function createSchema() {
  const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
    plugins: [RelayPlugin, PrismaNextPlugin],
    relay: {},
    prisma: { client: db.client },
  });
  const task = builder.prismaInterface('Task', {
    fields: (t) => ({
      id: t.exposeID('id'),
      title: t.exposeString('title'),
      owner: t.relation('owner'),
    }),
  });
  builder.prismaObject('Bug', {
    interfaces: [task],
    fields: (t) => ({ severity: t.exposeString('severity') }),
  });
  builder.prismaObject('Feature', {
    interfaces: [task],
    fields: (t) => ({ priority: t.exposeInt('priority') }),
  });
  builder.prismaObject('User', {
    fields: (t) => ({
      email: t.exposeString('email'),
      tasks: t.relation('tasks', { query: { orderBy: { id: 'asc' } } }),
    }),
  });
  builder.queryType({
    fields: (t) => ({
      tasks: t.prismaField({
        type: ['Task'],
        collection: () => db.orm.Task.orderBy((row) => row.id.asc()),
      }),
      bugs: t.prismaField({ type: ['Bug'], collection: () => db.orm.Task.variant('bug') }),
      // A variant's own collection is its base's narrowed to the variant.
      ownBugs: t.prismaField({ type: ['Bug'], collection: () => db.orm.Bug }),
      ownFeatures: t.prismaField({ type: ['Feature'], collection: () => db.orm.Feature }),
      featurePage: t.prismaConnection({
        type: 'Feature',
        collection: () => db.orm.Task.variant('feature'),
      }),
      users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
    }),
  });
  return builder.toSchema();
}

function createVariantSchema() {
  const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
    plugins: [RelayPlugin, PrismaNextPlugin],
    relay: {},
    prisma: { client: db.client },
  });
  const task = builder.prismaInterface('Task', {
    fields: (t) => ({
      title: t.exposeString('title'),
      owner: t.relation('owner'),
    }),
  });
  const bug = builder.prismaObject('Bug', {
    interfaces: [task],
    fields: (t) => ({
      severity: t.exposeString('severity'),
      reviewer: t.relation('reviewer', { nullable: true }),
    }),
  });
  const feature = builder.prismaNode('Feature', {
    interfaces: [task],
    id: { field: 'id' },
    collection: () => db.orm.Task.variant('feature'),
    select: ['priority'],
    fields: (t) => ({
      priority: t.exposeInt('priority'),
      // Reads the type-level select only.
      typePriority: t.int({ resolve: (feature) => feature.priority }),
    }),
  });
  builder.prismaObject('User', {
    fields: (t) => ({
      email: t.exposeString('email'),
      tasks: t.relation('tasks', { query: { orderBy: { id: 'asc' } } }),
      bugs: t.relation('tasks', { type: bug }),
      bugPage: t.relatedConnection('tasks', {
        type: bug,
        totalCount: true,
      }),
      newestBugs: t.relatedConnection('tasks', {
        type: bug,
        query: () => ({ orderBy: { id: 'desc' } }),
      }),
      reviews: t.relation('reviews'),
      // The selection beneath plans the rows as Bug, so they load narrowed to it.
      nestedBugs: t.field({
        type: [bug],
        select: (_args, _ctx, nestedSelection) => ({ tasks: nestedSelection() }),
        resolve: (user) => user.tasks,
      }),
      staticBugs: t.field({
        type: [bug],
        select: { tasks: { type: bug } },
        resolve: (user) => user.tasks,
      }),
      // Planned as the interface, whose selection holds the discriminator.
      nestedTasks: t.field({
        type: [task],
        select: (_args, _ctx, nestedSelection) => ({ tasks: nestedSelection() }),
        resolve: (user) => user.tasks,
      }),
      // Loads every task, as written.
      staticTasks: t.field({
        type: [task],
        select: { tasks: true },
        resolve: (user) => user.tasks,
      }),
      newestBug: t.field({
        type: [bug],
        select: { tasks: { type: bug, orderBy: { id: 'desc' }, limit: 1 } },
        resolve: (user) => user.tasks,
      }),
      // A variant's own column orders its rows.
      severeBugs: t.field({
        type: [bug],
        select: { tasks: { type: bug, orderBy: { severity: 'desc' } } },
        resolve: (user) => user.tasks,
      }),
      bugReviewers: t.stringList({
        select: { tasks: { type: bug, select: { reviewer: true } } },
        resolve: (user) => user.tasks.map((bug) => bug.reviewer?.email ?? ''),
      }),
      // A variant with a table of its own.
      staticFeatures: t.field({
        type: [feature],
        select: { tasks: { type: feature } },
        resolve: (user) => user.tasks,
      }),
    }),
  });
  builder.prismaObject('Note', {
    fields: (t) => ({
      id: t.exposeID('id'),
      bug: t.relation('task', { type: bug }),
    }),
  });
  builder.queryType({
    fields: (t) => ({
      tasks: t.prismaField({
        type: ['Task'],
        collection: () => db.orm.Task.orderBy((row) => row.id.asc()),
      }),
      bugs: t.prismaField({ type: ['Bug'], collection: () => db.orm.Task.variant('bug') }),
      users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
      notes: t.prismaField({
        type: ['Note'],
        collection: () => db.orm.Note.orderBy((row) => row.id.asc()),
      }),
    }),
  });
  return builder.toSchema();
}

function builderTask(
  builder: PothosSchemaTypes.SchemaBuilder<
    PothosSchemaTypes.ExtendDefaultTypes<{ PrismaContract: Contract }>
  >,
  resolveType?: () => string,
) {
  return builder.prismaInterface('Task', {
    ...(resolveType ? { resolveType } : {}),
    fields: (t) => ({ title: t.exposeString('title') }),
  });
}

const email = 'a@example.com';

describe('native model inheritance', () => {
  it('routes interface rows by discriminator and plans variant fragments into one query', async () => {
    const result = await run(
      createSchema(),
      '{ tasks { __typename id owner { email } ... on Bug { severity } ... on Feature { priority } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.tasks).toEqual([
      { __typename: 'Bug', id: 't1', owner: { email }, severity: 'high' },
      { __typename: 'Feature', id: 't2', owner: { email }, priority: 5 },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('routes rows that select no discriminator-bearing field', async () => {
    const result = await run(
      createSchema(),
      '{ tasks { __typename } users { tasks { __typename title } } }',
    );
    expect(result.data).toEqual({
      tasks: [{ __typename: 'Bug' }, { __typename: 'Feature' }],
      users: [
        {
          tasks: [
            { __typename: 'Bug', title: 'bug1' },
            { __typename: 'Feature', title: 'feat1' },
          ],
        },
      ],
    });
  });

  it('loads a variant with its inherited fields and relations', async () => {
    const result = await run(
      createSchema(),
      '{ bugs { id title severity owner { email } } featurePage(first: 1) { edges { node { title priority } } } }',
    );
    expect(result.data).toEqual({
      bugs: [{ id: 't1', title: 'bug1', severity: 'high', owner: { email } }],
      featurePage: { edges: [{ node: { title: 'feat1', priority: 5 } }] },
    });
  });

  it("loads a variant through its own collection, which holds only the variant's rows", async () => {
    const result = await run(
      createSchema(),
      '{ ownBugs { id title severity owner { email } } ownFeatures { id title priority } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      ownBugs: [{ id: 't1', title: 'bug1', severity: 'high', owner: { email } }],
      ownFeatures: [{ id: 't2', title: 'feat1', priority: 5 }],
    });
  });

  it('reloads variants through the base collection', async () => {
    const result = await run(
      createSchema(),
      '{ tasks { id ... on Bug { owner { email } severity } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.tasks).toEqual([
      { id: 't1', owner: { email }, severity: 'high' },
      { id: 't2' },
    ]);
  });

  it('loads a relation a variant declares through orm.Task.variant()', async () => {
    const result = await run(createVariantSchema(), '{ bugs { title reviewer { email } } }');
    expect(result.data).toEqual({ bugs: [{ title: 'bug1', reviewer: { email } }] });
    expect(result.statements).toHaveLength(1);
  });

  it('loads a variant-declared relation beneath the base interface through the loader', async () => {
    const source = '{ tasks { title ... on Bug { reviewer { email } } } }';
    const result = await run(createVariantSchema(), source);
    expect(result.data).toEqual({
      tasks: [{ title: 'bug1', reviewer: { email } }, { title: 'feat1' }],
    });
    expect(result.statements).toHaveLength(2);
  });

  it('narrows a relation and connection typed as a variant to that variant', async () => {
    const result = await run(
      createVariantSchema(),
      `{ users {
        bugs { __typename title reviewer { email } }
        bugPage(first: 5) { totalCount edges { node { title } } }
      } }`,
    );
    expect(result.data.users).toEqual([
      {
        bugs: [{ __typename: 'Bug', title: 'bug1', reviewer: { email } }],
        bugPage: { totalCount: 1, edges: [{ node: { title: 'bug1' } }] },
      },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it.each([
    // The selection beneath is planned with the rows.
    ['nestedBugs', 'title severity reviewer { email }', { reviewer: { email } }],
    // The rows load with every column, but nothing beneath them.
    ['staticBugs', 'title severity', {}],
    ['newestBug', 'title severity', {}],
    ['severeBugs', 'title severity', {}],
  ])("narrows a field select's to-many relation to the variant its entry names (%s)", async (field, selection, more) => {
    const result = await run(createVariantSchema(), `{ users { ${field} { ${selection} } } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      { [field]: [{ title: 'bug1', severity: 'high', ...more }] },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('routes the rows nestedSelection plans as a discriminated interface', async () => {
    const result = await run(
      createVariantSchema(),
      '{ users { nestedTasks { __typename title ... on Bug { severity } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      {
        nestedTasks: [
          { __typename: 'Bug', title: 'bug1', severity: 'high' },
          { __typename: 'Feature', title: 'feat1' },
        ],
      },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it("loads a static select's to-many relation whole without a type", async () => {
    const result = await run(
      createVariantSchema(),
      '{ users { staticTasks { __typename title } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      {
        staticTasks: [
          { __typename: 'Bug', title: 'bug1' },
          { __typename: 'Feature', title: 'feat1' },
        ],
      },
    ]);
  });

  it("loads a variant's relation in the nested select of an entry typed as that variant", async () => {
    const result = await run(createVariantSchema(), '{ users { bugReviewers } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ bugReviewers: [email] }]);
    expect(result.statements).toHaveLength(1);
  });

  it('narrows a static select entry to a variant with a table of its own', async () => {
    const result = await run(
      createVariantSchema(),
      '{ users { staticFeatures { title priority typePriority } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      { staticFeatures: [{ title: 'feat1', priority: 5, typePriority: 5 }] },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('pages a connection typed as a variant under the order its orderBy chose', async () => {
    const result = await run(
      createVariantSchema(),
      '{ users { newestBugs(first: 5) { pageInfo { endCursor } edges { node { title } } } } }',
    );
    expect(result.errors).toBeUndefined();
    const [{ newestBugs }] = result.data.users;
    expect(newestBugs.edges).toEqual([{ node: { title: 'bug1' } }]);
    expect(newestBugs.pageInfo.endCursor).toEqual(expect.any(String));
    expect(result.statements[0].sql).toMatch(/ORDER BY [^)]*"id" DESC/);
  });

  it('resolves a to-one relation typed as a variant to null for rows of another variant', async () => {
    const schema = createVariantSchema();
    expect(printSchema(schema)).toContain('bug: Bug\n');
    const result = await run(schema, '{ notes { id bug { severity } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([
      { id: 'n1', bug: { severity: 'high' } },
      { id: 'n2', bug: null },
    ]);
  });

  it('narrows a to-one relation by its discriminator without a hierarchy interface', async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const bug = builder.prismaObject('Bug', {
      fields: (t) => ({ severity: t.exposeString('severity', { nullable: true }) }),
    });
    builder.prismaObject('Note', {
      fields: (t) => ({ id: t.exposeID('id'), bug: t.relation('task', { type: bug }) }),
    });
    builder.queryType({
      fields: (t) => ({
        notes: t.prismaField({
          type: ['Note'],
          collection: () => db.orm.Note.orderBy((row) => row.id.asc()),
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ notes { id bug { severity } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([
      { id: 'n1', bug: { severity: 'high' } },
      { id: 'n2', bug: null },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('filters a relation targeting a single-table variant by discriminator', async () => {
    const result = await run(createVariantSchema(), '{ users { reviews { title severity } } }');
    expect(result.data.users).toEqual([{ reviews: [{ title: 'bug1', severity: 'high' }] }]);
  });

  it('loads relations a variant target inherits', async () => {
    const source = '{ users { reviews { title owner { email } reviewer { email } } } }';
    const result = await run(createVariantSchema(), source);
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      { reviews: [{ title: 'bug1', owner: { email }, reviewer: { email } }] },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('plans fragments on Node for the implementations that are nodes', async () => {
    const result = await run(createVariantSchema(), '{ tasks { __typename ... on Node { id } } }');
    expect(result.errors).toBeUndefined();
    const [bug, feature] = result.data.tasks;
    expect(bug).toEqual({ __typename: 'Bug' });
    expect(Buffer.from(feature.id, 'base64').toString()).toBe('Feature:t2');
    expect(result.statements).toHaveLength(1);
  });

  it('plans a variant nested in a field-less fragment on Node in one statement', async () => {
    const schema = createVariantSchema();
    const direct = await run(schema, '{ tasks { ... on Feature { typePriority } } }');
    const nested = await run(
      schema,
      '{ tasks { ... on Node { ... on Feature { typePriority } } } }',
    );
    expect(nested.errors).toBeUndefined();
    expect(nested.data).toEqual(direct.data);
    expect(nested.data).toEqual({ tasks: [{}, { typePriority: 5 }] });
    expect(direct.statements).toHaveLength(1);
    expect(nested.statements).toHaveLength(1);
  });

  it("names the base collection a variant's reload needs when the client lacks it", async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: {
        context: db.client.context,
        client: () => ({ orm: { User: db.orm.User } }) as never,
      },
    });
    const bug = builder.prismaObject('Bug', {
      fields: (t) => ({ owner: t.relation('owner') }),
    });
    builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
    builder.queryType({
      // @ts-expect-error a row built by hand isn't planned; it reloads
      fields: (t) => ({ bug: t.field({ type: bug, resolve: () => ({ id: 't1' }) }) }),
    });
    const result = await run(builder.toSchema(), '{ bug { owner { email } } }');
    expect(detailOf(result.errors?.[0])).toBe(
      "prisma.client has no collection for 'Bug' (loaded through 'Task').",
    );
  });

  it("narrows a node's default collection to its variant", async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    builder.prismaNode('Bug', {
      id: { field: 'id' },
      fields: (t) => ({ severity: t.exposeString('severity') }),
    });
    builder.prismaNode('Feature', {
      id: { field: 'id' },
      fields: (t) => ({ priority: t.exposeInt('priority') }),
    });
    builder.queryType({});
    const id = (type: string, row: string) => Buffer.from(`${type}:${row}`).toString('base64');
    const result = await run(
      builder.toSchema(),
      'query ($ids: [ID!]!) { nodes(ids: $ids) { __typename ... on Bug { severity } ... on Feature { priority } } }',
      {
        variables: {
          ids: [id('Bug', 't1'), id('Bug', 't2'), id('Feature', 't2'), id('Feature', 't1')],
        },
      },
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.nodes).toEqual([
      { __typename: 'Bug', severity: 'high' },
      null,
      { __typename: 'Feature', priority: 5 },
      null,
    ]);
  });

  it('does not reload inherited fields the interface query loaded', async () => {
    const result = await run(createVariantSchema(), '{ users { tasks { owner { email } } } }');
    expect(result.data.users).toEqual([{ tasks: [{ owner: { email } }, { owner: { email } }] }]);
    expect(result.statements).toHaveLength(1);
  });

  describe('component fragments on interfaces', () => {
    // Titled has no model and is implemented by Task itself, which supplies its field; Node has
    // no model and is implemented only by Task's implementations. Feature's type-level select is
    // the one a fragment entering it must carry.
    function createComponentSchema() {
      const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
        plugins: [RelayPlugin, PrismaNextPlugin],
        relay: {},
        prisma: { client: db.client },
      });
      const titled = builder.interfaceRef<object>('Titled').implement({
        fields: (t) => ({ title: t.string({ resolve: () => '' }) }),
      });
      const task = builder.prismaInterface('Task', {
        interfaces: [titled],
        fields: (t) => ({ title: t.exposeString('title'), owner: t.relation('owner') }),
      });
      const bug = builder.prismaNode('Bug', {
        interfaces: [titled, task],
        id: { field: 'id' },
        collection: () => db.orm.Task.variant('bug'),
        fields: (t) => ({ severity: t.exposeString('severity') }),
      });
      // Its field reads only what an implementation's type-level select loads.
      const prioritized = builder.interfaceRef<{ priority: number }>('Prioritized').implement({
        fields: (t) => ({ priority: t.int({ resolve: (row) => row.priority }) }),
      });
      builder.prismaNode('Feature', {
        interfaces: [titled, task, prioritized],
        id: { field: 'id' },
        collection: () => db.orm.Task.variant('feature'),
        select: ['priority'],
        fields: (t) => ({ typePriority: t.int({ resolve: (feature) => feature.priority }) }),
      });
      builder.prismaObject('User', {
        fields: (t) => ({
          email: t.exposeString('email'),
          tasks: t.relation('tasks', { query: { orderBy: { id: 'asc' } } }),
          bugs: t.relation('tasks', { type: bug }),
        }),
      });
      builder.queryType({
        fields: (t) => ({
          tasks: t.prismaField({
            type: ['Task'],
            collection: () => db.orm.Task.orderBy((row) => row.id.asc()),
          }),
          bugs: t.prismaField({ type: ['Bug'], collection: () => db.orm.Task.variant('bug') }),
          users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
        }),
      });
      return builder.toSchema();
    }

    const fragments = `
      fragment TitledFields on Titled { title }
      fragment NodeFields on Node { id }
      fragment OwnerFields on User { email }
      fragment TaskCard on Task { ...TitledFields owner { ...OwnerFields } }
      fragment BugCard on Bug { ...TaskCard ...NodeFields severity }
      fragment FeatureCard on Feature { ...NodeFields typePriority }
    `;
    const bugId = Buffer.from('Bug:t1').toString('base64');
    const featureId = Buffer.from('Feature:t2').toString('base64');
    const bugCard = { title: 'bug1', owner: { email }, id: bugId, severity: 'high' };
    const schema = createComponentSchema();

    it('plans interface fragments spread into a concrete type in one statement', async () => {
      const result = await run(
        schema,
        `query { bugs { ...TitledFields ...TaskCard ...NodeFields } } ${fragments}`,
      );
      expect(result.errors).toBeUndefined();
      expect(result.data.bugs).toEqual([{ title: 'bug1', owner: { email }, id: bugId }]);
      expect(result.statements).toHaveLength(1);
    });

    it('plans nested spreads, and one fragment spread in several places, in one statement', async () => {
      const result = await run(
        schema,
        `query { users { ...OwnerFields bugs { ...BugCard } tasks { ...TaskCard ...BugCard ...FeatureCard } } } ${fragments}`,
      );
      expect(result.errors).toBeUndefined();
      expect(result.data.users).toEqual([
        {
          email,
          bugs: [bugCard],
          tasks: [bugCard, { title: 'feat1', owner: { email }, id: featureId, typePriority: 5 }],
        },
      ]);
      expect(result.statements).toHaveLength(1);
    });

    it('plans a fragment on Node beneath the interface for the implementations', async () => {
      const result = await run(
        schema,
        `query { tasks { ...TitledFields ...NodeFields ... on Node { ... on Feature { typePriority } } } } ${fragments}`,
      );
      expect(result.errors).toBeUndefined();
      expect(result.data.tasks).toEqual([
        { title: 'bug1', id: bugId },
        { title: 'feat1', id: featureId, typePriority: 5 },
      ]);
      expect(result.statements).toHaveLength(1);
    });

    it("loads a model-less interface's field through a variant's type-level select", async () => {
      const result = await run(
        schema,
        'query { tasks { ...PrioritizedFields } } fragment PrioritizedFields on Prioritized { priority }',
      );
      expect(result.errors).toBeUndefined();
      expect(result.data.tasks).toEqual([{}, { priority: 5 }]);
      expect(result.statements).toHaveLength(1);
    });

    it('plans interface fragments through node and nodes', async () => {
      const node = await run(schema, `query { node(id: "${bugId}") { ...BugCard } } ${fragments}`);
      expect(node.errors).toBeUndefined();
      expect(node.data.node).toEqual(bugCard);
      expect(node.statements).toHaveLength(1);

      const nodes = await run(
        schema,
        `query { nodes(ids: ["${bugId}", "${featureId}"]) { ...BugCard ...FeatureCard ...TitledFields } } ${fragments}`,
      );
      expect(nodes.errors).toBeUndefined();
      expect(nodes.data.nodes).toEqual([
        bugCard,
        { id: featureId, typePriority: 5, title: 'feat1' },
      ]);
      // One statement per type.
      expect(nodes.statements).toHaveLength(2);
    });

    it('plans a fragment beside direct fields on the same relation in one statement', async () => {
      const result = await run(
        schema,
        `query { users { tasks { title owner { email } } ...UserTasks } }
        fragment UserTasks on User { tasks { ...TaskCard ...NodeFields } } ${fragments}`,
      );
      expect(result.errors).toBeUndefined();
      expect(result.data.users).toEqual([
        {
          tasks: [
            { title: 'bug1', owner: { email }, id: bugId },
            { title: 'feat1', owner: { email }, id: featureId },
          ],
        },
      ]);
      expect(result.statements).toHaveLength(1);
    });
  });

  describe('default resolveType', () => {
    function build(
      register: (
        builder: PothosSchemaTypes.SchemaBuilder<
          PothosSchemaTypes.ExtendDefaultTypes<{ PrismaContract: Contract }>
        >,
        task: ReturnType<typeof builderTask>,
      ) => void,
      resolveType?: () => string,
    ) {
      const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
        plugins: [PrismaNextPlugin],
        prisma: { client: db.client },
      });
      const task = builderTask(builder, resolveType);
      register(builder, task);
      builder.queryType({
        fields: (t) => ({
          tasks: t.prismaField({
            type: [task],
            collection: () => db.orm.Task.orderBy((row) => row.id.asc()),
          }),
        }),
      });
      return builder.toSchema();
    }

    it('routes rows to a variant registered under a custom name', async () => {
      const schema = build((builder, task) => {
        builder.prismaObject('Bug', {
          variant: 'BugReport',
          interfaces: [task],
          fields: () => ({}),
        });
        builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
      });
      const result = await run(schema, '{ tasks { __typename title } }');
      expect(result.data.tasks).toEqual([
        { __typename: 'BugReport', title: 'bug1' },
        { __typename: 'Feature', title: 'feat1' },
      ]);
    });

    it.each([
      ['base first', false],
      ['variant first', true],
    ])('routes to a type implementing base and variant interfaces (%s)', async (_, reversed) => {
      const schema = build((builder, task) => {
        const bugFields = builder.prismaInterface('Bug', {
          variant: 'BugFields',
          interfaces: [task],
          resolveType: () => 'PlainBug',
          fields: (t) => ({ severity: t.exposeString('severity') }),
        });
        builder.objectType(builder.objectRef<{ id: string }>('PlainBug'), {
          interfaces: (reversed ? [bugFields, task] : [task, bugFields]) as never,
          fields: () => ({}),
        });
        builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
      });
      const result = await run(schema, '{ tasks { __typename ... on BugFields { severity } } }');
      expect(result.errors).toBeUndefined();
      expect(result.data.tasks).toEqual([
        { __typename: 'PlainBug', severity: 'high' },
        { __typename: 'Feature' },
      ]);
    });

    it('rejects a type implementing the interfaces of two variants', () => {
      expect(() =>
        build((builder, task) => {
          const variantFields = (model: 'Bug' | 'Feature') =>
            builder.prismaInterface(model, {
              name: `${model}Fields`,
              interfaces: [task],
              resolveType: () => 'Hybrid',
              fields: () => ({}),
            });
          builder.objectType(builder.objectRef<{ id: string }>('Hybrid'), {
            interfaces: [task, variantFields('Bug'), variantFields('Feature')] as never,
            fields: () => ({}),
          });
        }),
      ).toThrow(
        "'Hybrid' is of model 'Bug' but implements prismaInterface 'FeatureFields' of model 'Feature'. " +
          "A type can only implement the prismaInterfaces of its model and of its model's root.",
      );
    });

    it('rejects a variant type implementing the interface of another variant', () => {
      expect(() =>
        build((builder, task) => {
          const featureFields = builder.prismaInterface('Feature', {
            variant: 'FeatureFields',
            interfaces: [task],
            fields: () => ({}),
          });
          builder.prismaObject('Bug', {
            interfaces: [task, featureFields] as never,
            fields: () => ({}),
          });
        }),
      ).toThrow(
        "'Bug' is of model 'Bug' but implements prismaInterface 'FeatureFields' of model 'Feature'. " +
          "A type can only implement the prismaInterfaces of its model and of its model's root.",
      );
    });

    it('rejects a type of the root model implementing the interface of a variant', () => {
      expect(() =>
        build((builder, task) => {
          const bugFields = builder.prismaInterface('Bug', {
            variant: 'BugFields',
            interfaces: [task],
            fields: (t) => ({ severity: t.exposeString('severity') }),
          });
          builder.prismaObject('Bug', { interfaces: [task, bugFields], fields: () => ({}) });
          builder.prismaObject('Task', {
            variant: 'PlainTask',
            interfaces: [bugFields] as never,
            fields: () => ({}),
          });
          builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
        }),
      ).toThrow(
        "'PlainTask' is of model 'Task' but implements prismaInterface 'BugFields' of model 'Bug'. " +
          "A type can only implement the prismaInterfaces of its model and of its model's root.",
      );
    });

    it('fails the build when a variant has no implementing type', () => {
      expect(() =>
        build((builder, task) => {
          builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
        }),
      ).toThrow(/variant model 'Feature' \('feature'\) has no implementing type/);
    });

    it('fails the build when a variant has several implementing types', () => {
      expect(() =>
        build((builder, task) => {
          builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
          builder.prismaObject('Bug', {
            variant: 'BugReport',
            interfaces: [task],
            fields: () => ({}),
          });
          builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
        }),
      ).toThrow(/variant model 'Bug' \('bug'\) has several implementing types \(Bug, BugReport\)/);
    });

    it('routes rows of an interface whose select is a column list', async () => {
      const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
        plugins: [PrismaNextPlugin],
        prisma: { client: db.client },
      });
      const task = builder.prismaInterface('Task', {
        select: ['title'],
        fields: (t) => ({ heading: t.string({ resolve: (row) => row.title.toUpperCase() }) }),
      });
      builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
      builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
      builder.queryType({
        fields: (t) => ({
          tasks: t.prismaField({
            type: [task],
            collection: () => db.orm.Task.orderBy((row) => row.id.asc()),
          }),
        }),
      });
      const result = await run(builder.toSchema(), '{ tasks { __typename heading } }');
      expect(result.errors).toBeUndefined();
      expect(result.data.tasks).toEqual([
        { __typename: 'Bug', heading: 'BUG1' },
        { __typename: 'Feature', heading: 'FEAT1' },
      ]);
      expect(result.statements).toHaveLength(1);
    });

    it('leaves routing to a resolveType the interface declares', () => {
      expect(() =>
        build(
          (builder, task) => {
            builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
          },
          () => 'Bug',
        ),
      ).not.toThrow();
    });
  });

  it('rejects a relation typed as a variant of another branch of its hierarchy', () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
    const feature = builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('User', {
      fields: (t) => ({ reviews: t.relation('reviews', { type: feature as never }) }),
    });
    builder.queryType({
      fields: (t) => ({ users: t.prismaField({ type: ['User'], collection: () => db.orm.User }) }),
    });
    expect(() => builder.toSchema()).toThrow(
      /t\.relation\('reviews'\) on 'User' targets model 'Bug' but its type is backed by model 'Feature'/,
    );
  });

  describe("a field select's relation typed as a variant of another branch", () => {
    function variantBuilder(select: unknown) {
      const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
        plugins: [PrismaNextPlugin],
        prisma: { client: db.client },
      });
      const task = builder.prismaInterface('Task', {
        fields: (t) => ({ title: t.exposeString('title') }),
      });
      builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
      const feature = builder.prismaObject('Feature', {
        interfaces: [task],
        fields: (t) => ({ title: t.exposeString('title') }),
      });
      builder.prismaObject('User', {
        fields: (t) => ({
          reviewed: t.field({
            type: [feature],
            select: select as never,
            resolve: (user) => (user as never as { reviews: never[] }).reviews,
          }),
        }),
      });
      builder.queryType({
        fields: (t) => ({
          users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
        }),
      });
      return builder;
    }

    it("rejects the request of nestedSelection's entry", async () => {
      const schema = variantBuilder(
        (_args: unknown, _ctx: unknown, nestedSelection: () => unknown) => ({
          reviews: nestedSelection(),
        }),
      ).toSchema();
      const result = await run(schema, '{ users { reviewed { title } } }');
      expect(result.errors?.[0].message).toBe('Unexpected error.');
      expect(detailOf(result.errors?.[0])).toMatch(
        /Field 'User\.reviewed' select targets model 'Bug' but its type is backed by model 'Feature'/,
      );
    });
  });

  it('rejects a relation typed as a model outside its hierarchy', () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const user = builder.prismaObject('User', {
      fields: (t) => ({ email: t.exposeString('email') }),
    });
    builder.prismaObjectField('User', 'tasks', (t) => t.relation('tasks', { type: user as never }));
    builder.queryType({
      fields: (t) => ({ users: t.prismaField({ type: ['User'], collection: () => db.orm.User }) }),
    });
    expect(() => builder.toSchema()).toThrow(
      /t\.relation\('tasks'\) on 'User' targets model 'Task' but its type is backed by unrelated model 'User'/,
    );
  });

  type Selects = { select?: object; field?: object };
  it.each([
    ['a type', (user: unknown): Selects => ({ select: { tasks: { type: user } } })],
    ['a field', (user: unknown): Selects => ({ field: { tasks: { type: user, limit: 1 } } })],
  ])("rejects a static select's relation entry typed as another model on %s", (_, selects) => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const plainUser = builder.prismaObject('User', {
      variant: 'PlainUser',
      fields: (t) => ({ email: t.exposeString('email') }),
    });
    const { select, field } = selects(plainUser);
    builder.prismaObject('User', {
      select: select as never,
      fields: (t) => ({
        email: t.exposeString('email'),
        ...(field ? { taskCount: t.int({ select: field as never, resolve: () => 0 }) } : {}),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
        plain: t.prismaField({ type: [plainUser], collection: () => db.orm.User }),
      }),
    });
    expect(() => builder.toSchema()).toThrow(
      /select\.tasks targets model 'Task' but its type is backed by unrelated model 'User'/,
    );
  });

  function rowSchema(row: object) {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const task = builderTask(builder);
    builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.queryType({
      fields: (t) => ({ task: t.field({ type: task, resolve: () => row as never }) }),
    });
    return builder.toSchema();
  }

  it('reloads an interface row returned without its discriminator', async () => {
    const result = await run(rowSchema({ id: 't1', title: 'bug1' }), '{ task { __typename } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ task: { __typename: 'Bug' } });
    expect(result.statements).toHaveLength(1);
  });

  it('reports an interface row whose discriminator names no variant', async () => {
    // The row is invalid on purpose, so no type would accept it.
    const row = { id: 't9', title: 'plain', type: 'task' };
    const result = await run(rowSchema(row), '{ task { title } }');
    expect(detailOf(result.errors?.[0])).toMatch(
      /discriminator 'type' does not match a variant of model 'Task'/,
    );
    // Logs often capture messages, so the row's value stays out of it.
    expect(result.errors?.[0].message).not.toContain('"task"');
    // A developer's error, which a server that masks errors hides from the client.
    expect(result.errors?.[0].originalError).toBeInstanceOf(Error);
    expect(result.errors?.[0].originalError).not.toBeInstanceOf(GraphQLError);
  });

  it('resolves connection helpers made before the model is registered as an interface', async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const pages = prismaConnectionHelpers(builder, 'Task', {});
    const task = builderTask(builder);
    builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('User', {
      fields: (t) => ({
        tasks: t.connection({
          type: pages.ref,
          select: (args, ctx) => ({
            tasks: pages.getQuery(args, ctx),
          }),
          resolve: (user, args, ctx) => pages.resolve(user.tasks, args, ctx),
        }),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
      }),
    });
    const result = await run(
      builder.toSchema(),
      '{ users { tasks { edges { node { __typename title } } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users[0].tasks.edges).toEqual([
      { node: { __typename: 'Bug', title: 'bug1' } },
      { node: { __typename: 'Feature', title: 'feat1' } },
    ]);
  });

  it("loads the discriminator into an interface's planned rows when the query selects no field", async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      select: ['title'],
      fields: (t) => ({ id: t.exposeID('id') }),
    });
    builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    const tasks = prismaConnectionHelpers(builder, task, {});
    const loaded: { type?: string }[] = [];
    builder.prismaObject('User', {
      fields: (t) => ({
        taskPage: t.connection({
          type: task,
          select: (args, ctx) => ({
            tasks: tasks.getQuery(args, ctx),
          }),
          resolve: (user, args, ctx) => {
            loaded.push(...user.tasks);
            return tasks.resolve(user.tasks, args, ctx);
          },
        }),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
      }),
    });
    const result = await run(
      builder.toSchema(),
      '{ users { taskPage(first: 5) { edges { node { __typename } } } } }',
    );
    expect(result.errors).toBeUndefined();
    const typenames = {
      edges: [{ node: { __typename: 'Bug' } }, { node: { __typename: 'Feature' } }],
    };
    expect(result.data).toEqual({ users: [{ taskPage: typenames }] });
    // The interface's selection includes the discriminator even when only `__typename` is asked.
    expect(loaded.map((row) => row.type)).toEqual(['bug', 'feature']);
  });

  it.each([
    [
      'an interface after object fields',
      'object',
      'interface',
      'prismaObject or prismaObjectField(s) and then with prismaInterface',
    ],
    [
      'object fields after an interface',
      'interface',
      'object',
      'prismaInterface or prismaInterfaceField(s) and then with prismaObject',
    ],
  ] as const)('rejects a model used as %s', (_, first, then, message) => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const use = (kind: 'interface' | 'object') =>
      kind === 'interface'
        ? builderTask(builder)
        : builder.prismaObjectFields('Task', (t) => ({ title: t.exposeString('title') }));
    use(first);
    expect(() => use(then)).toThrow(`Model 'Task' was used with ${message}`);
  });

  it("encodes a column a variant keeps in its own table through that column's codec", () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const config = getPluginConfig(builder);
    const codecs = config.codecs('Feature');
    const plan = {
      order: connectionOrder(config.context, 'Feature', codecs)({ priority: 'asc' }),
      codecs,
    };
    const wrap = (row: object) => buildConnectionPage([row as Record<string, unknown>], plan, {});
    // The integer codec refuses a value it doesn't hold; without it the value encodes as is.
    const opaque = wrap({ id: 't2', priority: { value: 'opaque' } });
    expect(() => opaque.pageInfo.endCursor).toThrow();
    expect(wrap({ id: 't2', priority: 5 }).pageInfo.endCursor).toEqual(expect.any(String));
  });
});

describe("a type's select entry typed as a variant", () => {
  function typeSelectBuilder(otherSelect?: (bug: object) => { tasks: unknown }) {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const task = builderTask(builder);
    const bug = builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({ severity: t.exposeString('severity') }),
    });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    const user = builder.prismaObject('User', {
      select: { tasks: { type: bug } },
      fields: (t) => ({
        email: t.exposeString('email'),
        bugs: t.field({ type: [bug], resolve: (user) => user.tasks }),
        severities: t.stringList({ resolve: (user) => user.tasks.map((bug) => bug.severity) }),
      }),
    });
    if (otherSelect) {
      builder.prismaObject('User', {
        variant: 'Reviewer',
        select: otherSelect(bug) as { tasks: true },
        fields: (t) => ({ email: t.exposeString('email') }),
      });
    }
    builder.queryType({
      fields: (t) => ({
        users: t.prismaField({ type: [user], collection: () => db.orm.User }),
      }),
    });
    return builder;
  }

  it('loads the rows narrowed to the variant with the parent', async () => {
    const result = await run(
      typeSelectBuilder().toSchema(),
      '{ users { severities bugs { title severity } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      { severities: ['high'], bugs: [{ title: 'bug1', severity: 'high' }] },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it.each([
    ['an entry of the ref', (bug: object) => ({ tasks: { type: bug } })],
    ["an entry of the ref's model name", () => ({ tasks: { type: 'Bug' } })],
  ])("agrees with another type's select of %s", (_, select) => {
    expect(() => typeSelectBuilder(select).toSchema()).not.toThrow();
  });

  it("rejects another type's select of the relation without the ref", () => {
    expect(() => typeSelectBuilder(() => ({ tasks: true })).toSchema()).toThrow(
      "'User' and 'Reviewer' both select 'tasks', with different definitions.",
    );
  });
});

describe("a variant's relations in a field's select", () => {
  const email = 'a@example.com';

  function reviewBuilder() {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const task = builderTask(builder);
    const feature = builder.prismaObject('Feature', {
      interfaces: [task],
      fields: (t) => ({ priority: t.exposeInt('priority') }),
    });
    builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
    builder.queryType({
      fields: (t) => ({
        tasks: t.prismaField({
          type: ['Task'],
          collection: () => db.orm.Task.orderBy((row) => row.id.asc()),
        }),
        bugs: t.prismaField({ type: ['Bug'], collection: () => db.orm.Task.variant('bug') }),
      }),
    });
    return { builder, task, feature };
  }

  function reviewedSchema() {
    const { builder, task } = reviewBuilder();
    builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({
        severity: t.exposeString('severity'),
        reviewerEmail: t.string({
          nullable: true,
          select: { reviewer: true },
          resolve: (bug) => bug.reviewer?.email,
        }),
      }),
    });
    return builder.toSchema();
  }

  function viaInterfaceSchema() {
    const { builder, task } = reviewBuilder();
    const Rev = builder.prismaInterface('Bug', {
      variant: 'Rev',
      fields: (t) => ({
        r: t.string({
          nullable: true,
          select: { reviewer: true },
          resolve: (bug) => bug.reviewer?.email,
        }),
      }),
    });
    builder.prismaObject('Bug', {
      interfaces: [task, Rev],
      fields: (t) => ({ severity: t.exposeString('severity') }),
    });
    return builder.toSchema();
  }

  it('loads in the one statement of a narrowed root', async () => {
    const result = await run(reviewedSchema(), '{ bugs { severity reviewerEmail } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ bugs: [{ severity: 'high', reviewerEmail: email }] });
    expect(result.statements).toHaveLength(1);
  });

  it('loads in the one statement of collectionFromInfo beneath a path', async () => {
    const { builder, task } = reviewBuilder();
    const Bug = builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({
        reviewerEmail: t.string({
          nullable: true,
          select: { reviewer: true },
          resolve: (bug) => bug.reviewer?.email,
        }),
      }),
    });
    const Filed = builder.objectRef<{ bug: unknown }>('Filed').implement({
      fields: (t) => ({
        bug: t.field({ type: Bug, nullable: true, resolve: (parent) => parent.bug as never }),
      }),
    });
    builder.mutationType({
      fields: (t) => ({
        file: t.field({
          type: Filed,
          resolve: async (_root, _args, context, info) => {
            const bugs = await collectionFromInfo({
              collection: db.orm.Task.variant('bug'),
              context,
              info,
              path: ['bug'],
              typeName: 'Bug',
            });
            return { bug: await bugs.first() };
          },
        }),
      }),
    });
    const result = await run(builder.toSchema(), 'mutation { file { bug { reviewerEmail } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ file: { bug: { reviewerEmail: email } } });
    expect(result.statements).toHaveLength(1);
  });

  it('narrows the root of collectionFromInfo with several paths to the typeName', async () => {
    const { builder, task, feature } = reviewBuilder();
    const Bug = builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({ severity: t.exposeString('severity') }),
    });
    builder.prismaObjectField(feature, 'championEmail', (t) =>
      t.string({
        nullable: true,
        select: { champion: true },
        resolve: (row) => row.champion?.email,
      }),
    );
    const Filed = builder.objectRef<{ task: unknown }>('Filed').implement({
      fields: (t) => ({
        bug: t.field({ type: Bug, nullable: true, resolve: (parent) => parent.task as never }),
        feature: t.field({
          type: feature,
          nullable: true,
          resolve: (parent) => parent.task as never,
        }),
      }),
    });
    builder.mutationType({
      fields: (t) => ({
        file: t.field({
          type: Filed,
          resolve: async (_root, _args, context, info) => {
            const features = await collectionFromInfo({
              collection: db.orm.Task.variant('feature'),
              context,
              info,
              paths: [['bug'], ['feature']],
              typeName: 'Feature',
            });
            return { task: await features.first() };
          },
        }),
      }),
    });
    const result = await run(
      builder.toSchema(),
      'mutation { file { feature { priority championEmail } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ file: { feature: { priority: 5, championEmail: email } } });
  });

  it('fails an unknown collectionFromInfo typeName without its detail', async () => {
    const { builder, task } = reviewBuilder();
    const Bug = builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({ severity: t.exposeString('severity') }),
    });
    builder.mutationType({
      fields: (t) => ({
        // A collection not narrowed to the variant reads other variants' rows too, which can't be
        // returned as it.
        unnarrowed: t.field({
          type: Bug,
          nullable: true,
          // @ts-expect-error the rows are planned as Task rows
          resolve: async (_root, _args, context, info) => {
            const tasks = await collectionFromInfo({
              collection: db.orm.Task,
              context,
              info,
              typeName: 'Bug',
            });
            return tasks.first();
          },
        }),
        unknown: t.field({
          type: Bug,
          nullable: true,
          resolve: async (_root, _args, context, info) => {
            const tasks = await collectionFromInfo({
              collection: db.orm.Task.variant('bug'),
              context,
              info,
              typeName: 'Bugg',
            });
            return tasks.first();
          },
        }),
      }),
    });
    const result = await run(builder.toSchema(), 'mutation { unknown { title } }');
    expect(detailOf(result.errors![0])).toBe("collectionFromInfo's typeName 'Bugg' isn't a type.");
  });

  // The deleted row can't be reloaded, so the variant's relations load with the delete.
  const deleteDb = useDatabase(contract, sql);

  it("returns a deleted bug's variant-only relation through typeName", async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: deleteDb.client },
    });
    const task = builderTask(builder);
    builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({ reviewer: t.relation('reviewer', { nullable: true }) }),
    });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
    builder.queryType({ fields: (t) => ({ ok: t.boolean({ resolve: () => true }) }) });
    builder.mutationType({
      fields: (t) => ({
        deleteBug: t.field({
          type: task,
          nullable: true,
          resolve: async (_root, _args, context, info) => {
            const bugs = await collectionFromInfo({
              collection: deleteDb.orm.Task.variant('bug').where({ id: 't1' }),
              context,
              info,
              typeName: 'Bug',
            });
            return bugs.deleteFirst();
          },
        }),
      }),
    });
    const result = await run(
      builder.toSchema(),
      'mutation { deleteBug { title ... on Bug { reviewer { email } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ deleteBug: { title: 'bug1', reviewer: { email } } });
    // The ORM's delete reads the row, then deletes it. Nothing reloads.
    expect(result.statements).toHaveLength(2);
  });

  it('reloads through the variant beneath a root that is not narrowed', async () => {
    const result = await run(
      reviewedSchema(),
      '{ tasks { title ... on Bug { severity reviewerEmail } ... on Feature { priority } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      tasks: [
        { title: 'bug1', severity: 'high', reviewerEmail: email },
        { title: 'feat1', priority: 5 },
      ],
    });
    // One for the tasks, and one batch for the bug's fields.
    expect(result.statements).toHaveLength(2);
  });

  it('has fields of a variant interface reload beneath a root that is not narrowed', async () => {
    const result = await run(viaInterfaceSchema(), '{ tasks { ... on Rev { r } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ tasks: [{ r: email }, {}] });
    expect(result.statements).toHaveLength(2);
  });

  it("loads a variant interface's select with the type's own fields on a narrowed root", async () => {
    const schema = viaInterfaceSchema();
    const fields = await run(schema, '{ bugs { severity } }');
    expect(fields.errors).toBeUndefined();
    expect(fields.data).toEqual({ bugs: [{ severity: 'high' }] });
    expect(fields.statements).toHaveLength(1);
    const inherited = await run(schema, '{ bugs { r } }');
    expect(inherited.data).toEqual({ bugs: [{ r: email }] });
    expect(inherited.statements).toHaveLength(1);
  });

  it("reloads a computed value of a variant's to-many relation in a field's select", async () => {
    // Moves `notes` to the variant, which the fixture's schema has no room for: a to-many relation
    // needs a unique key on the variant.
    const json = JSON.parse(
      readFileSync(new URL('./inheritance/contract.json', import.meta.url), 'utf8'),
    );
    const { models } = json.domain.namespaces.unbound;
    models.Bug.relations.notes = models.Task.relations.notes;
    delete models.Task.relations.notes;
    const moved = contractFromJson(json) as unknown as Contract;
    const movedDb = useDatabase(moved, sql);
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: movedDb.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({
        noteTotal: t.int({
          select: { notes: (notes) => ({ noteTotal: notes.count() }) },
          resolve: (bug) => bug.noteTotal,
        }),
      }),
    });
    builder.prismaObject('Feature', { interfaces: [task] });
    builder.queryType({
      fields: (t) => ({
        tasks: t.prismaField({
          type: ['Task'],
          collection: () => movedDb.orm.Task.orderBy((row) => row.id.asc()),
        }),
        bugs: t.prismaField({ type: ['Bug'], collection: () => movedDb.orm.Task.variant('bug') }),
      }),
    });
    const schema = builder.toSchema();
    const narrowed = await run(schema, '{ bugs { noteTotal } }');
    expect(narrowed.errors).toBeUndefined();
    expect(narrowed.data).toEqual({ bugs: [{ noteTotal: 1 }] });
    expect(narrowed.statements).toHaveLength(1);
    const result = await run(schema, '{ tasks { ... on Bug { noteTotal } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ tasks: [{ noteTotal: 1 }, {}] });
    expect(result.statements).toHaveLength(2);
  });

  it('loads a computed value of a base relation beneath a relation targeting a variant', async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({
        noteTotal: t.int({
          select: { notes: (notes) => ({ noteTotal: notes.count() }) },
          resolve: (bug) => bug.noteTotal,
        }),
      }),
    });
    builder.prismaObject('Feature', { interfaces: [task] });
    builder.prismaObject('User', { fields: (t) => ({ reviews: t.relation('reviews') }) });
    builder.queryType({
      fields: (t) => ({ users: t.prismaField({ type: ['User'], collection: () => db.orm.User }) }),
    });
    const result = await run(builder.toSchema(), '{ users { reviews { noteTotal } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ users: [{ reviews: [{ noteTotal: 1 }] }] });
    expect(result.statements).toHaveLength(1);
  });

  it("reloads a variant relation's computed value when a base relation's loaded", async () => {
    // Adds a to-many relation to the variant, which the fixture's schema has no room for.
    const json = JSON.parse(
      readFileSync(new URL('./inheritance/contract.json', import.meta.url), 'utf8'),
    );
    const { models } = json.domain.namespaces.unbound;
    models.Bug.relations.bugNotes = models.Task.relations.notes;
    const movedDb = useDatabase(contractFromJson(json) as unknown as Contract, sql);
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: movedDb.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.prismaObject('Bug', {
      interfaces: [task],
      fields: (t) => ({
        noteTotal: t.int({
          // The contract's type doesn't have `bugNotes`.
          select: {
            bugNotes: (sub: { count(): unknown }) => ({ noteTotal: sub.count() }),
          } as never,
          resolve: (bug) => (bug as unknown as { noteTotal: number }).noteTotal,
        }),
        baseTotal: t.int({
          select: { notes: (notes) => ({ baseTotal: notes.count() }) },
          resolve: (bug) => bug.baseTotal,
        }),
      }),
    });
    builder.prismaObject('Feature', { interfaces: [task] });
    builder.queryType({
      fields: (t) => ({
        tasks: t.prismaField({
          type: ['Task'],
          collection: () => movedDb.orm.Task.orderBy((row) => row.id.asc()),
        }),
      }),
    });
    const result = await run(
      builder.toSchema(),
      '{ tasks { ... on Bug { noteTotal baseTotal } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({ tasks: [{ noteTotal: 1, baseTotal: 1 }, {}] });
  });
});

describe('a relation name two variants declare', () => {
  const json = JSON.parse(
    readFileSync(new URL('./inheritance/contract.json', import.meta.url), 'utf8'),
  );
  // Feature gets a `reviewer` like Bug's, through a column of its own table.
  const { models } = json.domain.namespaces.unbound;
  const { Bug, Feature } = models;
  Feature.fields.reviewerId = Bug.fields.reviewerId;
  Feature.storage.fields.reviewerId = Bug.storage.fields.reviewerId;
  Feature.relations.reviewer = Bug.relations.reviewer;
  json.storage.namespaces.unbound.entries.table.feature.columns.reviewerId =
    json.storage.namespaces.unbound.entries.table.task.columns.reviewerId;
  const sharedDb = useDatabase(
    contractFromJson(json) as unknown as Contract,
    sql
      .replace('championId TEXT)', 'championId TEXT, reviewerId TEXT)')
      .replace(
        "INSERT INTO feature VALUES ('t2', 5, 'f2', 'u1')",
        "INSERT INTO feature VALUES ('t2', 5, 'f2', 'u1', NULL)",
      ),
  );
  const createSharedBuilder = (bugFields: (t: never) => object = () => ({})) => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: sharedDb.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ id: t.exposeID('id'), owner: t.relation('owner') }),
    });
    builder.prismaObject('Bug', { interfaces: [task], fields: bugFields as never });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('User', {
      fields: (t) => ({ email: t.exposeString('email'), tasks: t.relation('tasks') }),
    });
    builder.queryType({
      fields: (t) => ({
        tasks: t.prismaField({
          type: ['Task'],
          collection: () => sharedDb.orm.Task.orderBy((row) => row.id.asc()),
        }),
      }),
    });
    return builder;
  };

  it('leaves the rest of the hierarchy usable', async () => {
    const result = await run(
      createSharedBuilder().toSchema(),
      '{ tasks { __typename id owner { email tasks { id } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.tasks.map((task: { __typename: string }) => task.__typename)).toEqual([
      'Bug',
      'Feature',
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('rejects a field that loads the shared name when the schema is built', () => {
    const builder = createSharedBuilder(((t: { relation: (name: string) => unknown }) => ({
      reviewer: t.relation('reviewer'),
    })) as never);
    expect(() => builder.toSchema()).toThrow(
      new PothosSchemaError(
        "model 'Bug': relation 'reviewer' is ambiguous across variants of 'Task'. Give each variant's relation a distinct name.",
      ),
    );
  });

  it('rejects a select that names the shared name when the schema is built', () => {
    const builder = createSharedBuilder(((t: { string: (options: object) => unknown }) => ({
      reviewer: t.string({
        nullable: true,
        select: { reviewer: true },
        resolve: () => null,
      }),
    })) as never);
    expect(() => builder.toSchema()).toThrow(
      "Select of model 'Task': relation 'reviewer' is ambiguous across variants",
    );
  });
});

describe('a relation targeting a variant model with a table of its own', () => {
  function createFeatureSchema(database = db) {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: database.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title'), owner: t.relation('owner') }),
    });
    builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Feature', {
      interfaces: [task],
      fields: (t) => ({
        priority: t.exposeInt('priority'),
        champion: t.relation('champion', { nullable: true }),
        featureNotes: t.relation('featureNotes'),
      }),
    });
    builder.prismaObject('Note', {
      fields: (t) => ({
        id: t.exposeID('id'),
        feature: t.relation('feature', { nullable: true }),
      }),
    });
    builder.prismaObject('User', {
      fields: (t) => ({
        email: t.exposeString('email'),
        championed: t.relation('championed'),
        championPage: t.relatedConnection('championed', {
          query: () => ({ orderBy: { id: 'asc' } }),
        }),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        notes: t.prismaField({
          type: ['Note'],
          collection: () => database.orm.Note.orderBy((row) => row.id.asc()),
        }),
        users: t.prismaField({ type: ['User'], collection: () => database.orm.User }),
      }),
    });
    return builder.toSchema();
  }

  const feature = { title: 'feat1', priority: 5, owner: { email } };

  it('loads the base columns and relations of a to-one relation', async () => {
    const result = await run(
      createFeatureSchema(),
      '{ notes { id feature { title priority owner { email } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([
      { id: 'n1', feature: null },
      { id: 'n2', feature },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('loads the base columns and relations of a to-many relation and connection', async () => {
    const result = await run(
      createFeatureSchema(),
      `{ users {
        championed { title priority owner { email } }
        championPage { edges { node { title priority } } }
      } }`,
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      {
        championed: [feature],
        championPage: { edges: [{ node: { title: 'feat1', priority: 5 } }] },
      },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it("includes the variant's own relations and nests beneath them", async () => {
    const result = await run(
      createFeatureSchema(),
      '{ notes { feature { champion { email } featureNotes { id feature { title } } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.notes[1]).toEqual({
      feature: { champion: { email }, featureNotes: [{ id: 'n2', feature: { title: 'feat1' } }] },
    });
    expect(result.statements).toHaveLength(1);
  });

  describe("connection helpers whose nodes are a relation's rows", () => {
    function helperSchema() {
      const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
        plugins: [RelayPlugin, PrismaNextPlugin],
        relay: {},
        prisma: { client: db.client },
      });
      const task = builder.prismaInterface('Task', {
        fields: (t) => ({ title: t.exposeString('title'), owner: t.relation('owner') }),
      });
      builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
      builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
      builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
      const features = prismaConnectionHelpers(builder, 'Note', {
        query: () => ({ orderBy: { id: 'asc' } }),
        select: (nodeSelection) => ({ feature: nodeSelection() }),
        resolveNode: (note) => note.feature,
      });
      const Feature = builder.prismaObject('Feature', {
        interfaces: [task],
        fields: (t) => ({ priority: t.exposeInt('priority') }),
      });
      builder.prismaObjectField(Feature, 'noteFeatures', (t) =>
        t.connection({
          type: Feature,
          nodeNullable: true,
          select: (args, ctx) => ({
            featureNotes: features.getQuery(args, ctx),
          }),
          resolve: (feature, args, ctx) => features.resolve(feature.featureNotes, args, ctx),
        }),
      );
      builder.queryType({
        fields: (t) => ({
          features: t.prismaField({
            type: ['Feature'],
            collection: () => db.orm.Task.variant('feature'),
          }),
        }),
      });
      return builder.toSchema();
    }

    it("loads the base columns of a variant's nodes in a relation's page", async () => {
      const result = await run(
        helperSchema(),
        '{ features { noteFeatures { edges { node { title priority owner { email } } } } } }',
      );
      expect(result.errors).toBeUndefined();
      expect(result.data.features).toEqual([{ noteFeatures: { edges: [{ node: feature }] } }]);
      expect(result.statements).toHaveLength(1);
    });
  });

  function selectBuilder(
    plugins: (typeof ErrorsPlugin | typeof PrismaNextPlugin)[] = [PrismaNextPlugin],
  ) {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins,
      prisma: { client: db.client },
    });
    const feature = builder.prismaObject('Feature', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.queryType({
      fields: (t) => ({
        notes: t.prismaField({
          type: ['Note'],
          collection: () => db.orm.Note.orderBy((row) => row.id.asc()),
        }),
      }),
    });
    return { builder, feature };
  }
  const featureTitles = [{ featureTitle: null }, { featureTitle: 'feat1' }];

  it("loads its rows whole in a type's select", async () => {
    const { builder } = selectBuilder();
    builder.prismaObject('Note', {
      select: { feature: true },
      fields: (t) => ({
        featureTitle: t.string({ nullable: true, resolve: (note) => note.feature?.title }),
      }),
    });
    const result = await run(builder.toSchema(), '{ notes { featureTitle } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual(featureTitles);
    expect(result.statements).toHaveLength(1);
  });

  it("loads its rows whole in a field's static select", async () => {
    const { builder } = selectBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({
        featureTitle: t.string({
          nullable: true,
          select: { feature: true },
          resolve: (note) => note.feature?.title,
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ notes { featureTitle } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual(featureTitles);
    expect(result.statements).toHaveLength(1);
  });

  it("loads its rows whole in a field's select function", async () => {
    const { builder } = selectBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({
        featureTitle: t.string({
          nullable: true,
          select: () => ({ feature: true }),
          resolve: (note) => note.feature?.title,
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ notes { featureTitle } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual(featureTitles);
    expect(result.statements).toHaveLength(1);
  });

  it('loads its rows whole in a nested select', async () => {
    const { builder } = selectBuilder();
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', {
      fields: (t) => ({
        featureTitles: t.stringList({
          select: { tasks: { select: { notes: { select: { feature: true } } } } },
          resolve: (user) =>
            user.tasks.flatMap((task) => task.notes.map((note) => note.feature?.title ?? 'none')),
        }),
      }),
    });
    builder.queryField('users', (t) =>
      t.prismaField({ type: ['User'], collection: () => db.orm.User }),
    );
    const result = await run(builder.toSchema(), '{ users { featureTitles } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users[0].featureTitles.sort()).toEqual(['feat1', 'none']);
    expect(result.statements).toHaveLength(1);
  });

  it("loads its rows whole in a select function's nested select", async () => {
    const { builder } = selectBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({
        featureTitle: t.string({
          nullable: true,
          select: () => ({ task: { select: { notes: { select: { feature: true } } } } }),
          resolve: (note) => note.task.notes[0]?.feature?.title,
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ notes { featureTitle } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual(featureTitles);
    expect(result.statements).toHaveLength(1);
  });

  it("plans the rows of a field's select for a field returning them", async () => {
    const { builder, feature } = selectBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({
        selected: t.field({
          type: feature,
          nullable: true,
          select: (_args, _ctx, nestedSelection) => ({ feature: nestedSelection() }),
          resolve: (note) => note.feature,
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ notes { selected { title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([{ selected: null }, { selected: { title: 'feat1' } }]);
  });

  it("plans the rows of a field's select for a field returning a list of them", async () => {
    const { builder, feature } = selectBuilder();
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', {
      fields: (t) => ({
        selected: t.field({
          type: [feature],
          select: (_args, _ctx, nestedSelection) => ({ championed: nestedSelection() }),
          resolve: (user) => user.championed,
        }),
      }),
    });
    builder.queryField('users', (t) =>
      t.prismaField({ type: ['User'], collection: () => db.orm.User }),
    );
    const result = await run(builder.toSchema(), '{ users { selected { title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ selected: [{ title: 'feat1' }] }]);
  });

  function taskBuilder() {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.prismaObject('Bug', { interfaces: [task], fields: () => ({}) });
    const feature = builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.queryType({
      fields: (t) => ({
        notes: t.prismaField({
          type: ['Note'],
          collection: () => db.orm.Note.orderBy((row) => row.id.asc()),
        }),
        users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
      }),
    });
    return { builder, task, feature };
  }

  it("returns a field's static select rows as an interface", async () => {
    const { builder, task } = taskBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({
        task: t.field({
          type: task,
          nullable: true,
          select: { feature: true },
          resolve: (note) => note.feature,
        }),
      }),
    });
    builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
    const result = await run(builder.toSchema(), '{ notes { task { __typename title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([
      { task: null },
      { task: { __typename: 'Feature', title: 'feat1' } },
    ]);
  });

  it('returns the rows of several variants as an interface list', async () => {
    const { builder, task } = taskBuilder();
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', {
      fields: (t) => ({
        tasks: t.field({
          type: [task],
          select: { reviews: true, championed: true },
          resolve: (user) => [...user.reviews, ...user.championed],
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ users { tasks { __typename title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      {
        tasks: [
          { __typename: 'Bug', title: 'bug1' },
          { __typename: 'Feature', title: 'feat1' },
        ],
      },
    ]);
  });

  it('returns a typed variant select as an interface', async () => {
    const { builder, task, feature } = taskBuilder();
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', {
      fields: (t) => ({
        tasks: t.field({
          type: [task],
          select: { championed: { type: feature } },
          resolve: (user) => user.championed,
        }),
      }),
    });
    const result = await run(builder.toSchema(), '{ users { tasks { __typename title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ tasks: [{ __typename: 'Feature', title: 'feat1' }] }]);
  });

  it("returns a field's static select rows as a union", async () => {
    const { builder } = taskBuilder();
    const union = builder.unionType('AnyTask', {
      types: ['Bug', 'Feature'] as never,
      resolveType: (row) => ((row as { type: string }).type === 'bug' ? 'Bug' : 'Feature'),
    });
    builder.prismaObject('Note', {
      fields: (t) => ({
        task: t.field({
          type: union,
          nullable: true,
          select: { feature: true },
          resolve: (note) => note.feature as never,
        }),
      }),
    });
    builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
    const result = await run(
      builder.toSchema(),
      '{ notes { task { __typename ... on Feature { title } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([
      { task: null },
      { task: { __typename: 'Feature', title: 'feat1' } },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  // A select function's entries are only known when a request is planned.
  it("returns a select function's rows as an interface", async () => {
    const { builder, task } = taskBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({
        task: t.field({
          type: task,
          nullable: true,
          select: () => ({ feature: true }),
          resolve: (note) => note.feature,
        }),
      }),
    });
    builder.prismaObject('User', { fields: (t) => ({ email: t.exposeString('email') }) });
    const result = await run(builder.toSchema(), '{ notes { task { title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([{ task: null }, { task: { title: 'feat1' } }]);
  });

  // A relation's `type` is a ref of its target model or of a variant of it, so only a field's
  // select returns the rows of relations targeting different variants as one type.
  it('resolves the rows of relations targeting different variants as their object types', async () => {
    const { builder } = taskBuilder();
    builder.prismaObject('Note', {
      fields: (t) => ({ feature: t.relation('feature', { nullable: true }) }),
    });
    builder.prismaObject('User', {
      fields: (t) => ({
        reviews: t.relation('reviews'),
        championed: t.relation('championed'),
      }),
    });
    const result = await run(
      builder.toSchema(),
      `{
        users { reviews { __typename title } championed { __typename title } }
        notes { feature { __typename title } }
      }`,
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      users: [
        {
          reviews: [{ __typename: 'Bug', title: 'bug1' }],
          championed: [{ __typename: 'Feature', title: 'feat1' }],
        },
      ],
      notes: [{ feature: null }, { feature: { __typename: 'Feature', title: 'feat1' } }],
    });
  });

  it.each([
    't.relation',
    't.relatedConnection',
  ] as const)('resolves %s returning an interface of the variant model', async (helper) => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const featureLike = builder.prismaInterface('Feature', {
      resolveType: () => 'Spec',
      fields: (t) => ({ priority: t.exposeInt('priority') }),
    });
    builder.prismaObject('Feature', {
      variant: 'Spec',
      interfaces: [featureLike],
      fields: () => ({}),
    });
    builder.prismaObject('User', {
      fields: (t) => ({
        championed:
          helper === 't.relation'
            ? t.relation('championed')
            : t.relatedConnection('championed', {}),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        users: t.prismaField({ type: ['User'], collection: () => db.orm.User }),
      }),
    });
    const selection =
      helper === 't.relation'
        ? 'championed { __typename priority }'
        : 'championed { edges { node { __typename priority } } }';
    const result = await run(builder.toSchema(), `{ users { ${selection} } }`);
    expect(result.errors).toBeUndefined();
    const node = { __typename: 'Spec', priority: 5 };
    expect(result.data.users).toEqual([
      { championed: helper === 't.relation' ? [node] : { edges: [{ node }] } },
    ]);
  });

  function bugInterfaceBuilder(helper: 't.relation' | 't.relatedConnection', ownSelect: boolean) {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      ...(ownSelect ? {} : { select: { owner: true } }),
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    const bugLike = builder.prismaInterface('Bug', {
      interfaces: [task],
      ...(ownSelect ? { select: { owner: true } } : {}),
      resolveType: () => 'PlainBug',
      fields: () => ({}),
    });
    builder.prismaObject('Bug', {
      variant: 'PlainBug',
      interfaces: [task, bugLike],
      fields: () => ({}),
    });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', {
      fields: (t) => ({
        reviews:
          helper === 't.relation' ? t.relation('reviews') : t.relatedConnection('reviews', {}),
      }),
    });
    builder.queryType({
      fields: (t) => ({ users: t.prismaField({ type: ['User'], collection: () => db.orm.User }) }),
    });
    return builder;
  }

  it.each([
    't.relation',
    't.relatedConnection',
  ] as const)('resolves %s returning a variant interface with a base relation select', async (helper) => {
    const selection =
      helper === 't.relation'
        ? 'reviews { __typename title }'
        : 'reviews { edges { node { __typename title } } }';
    const result = await run(
      bugInterfaceBuilder(helper, true).toSchema(),
      `{ users { ${selection} } }`,
    );
    expect(result.errors).toBeUndefined();
    const node = { __typename: 'PlainBug', title: 'bug1' };
    expect(result.data.users).toEqual([
      { reviews: helper === 't.relation' ? [node] : { edges: [{ node }] } },
    ]);
  });

  it("loads an inherited interface's base relation select", async () => {
    const result = await run(
      bugInterfaceBuilder('t.relation', false).toSchema(),
      '{ users { reviews { __typename title } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ reviews: [{ __typename: 'PlainBug', title: 'bug1' }] }]);
  });

  it("loads a variant interface's to-many base relation select", async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    const bugLike = builder.prismaInterface('Bug', {
      interfaces: [task],
      select: { notes: true },
      resolveType: () => 'PlainBug',
      fields: () => ({}),
    });
    builder.prismaObject('Bug', {
      variant: 'PlainBug',
      interfaces: [task, bugLike],
      fields: () => ({}),
    });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', { fields: (t) => ({ reviews: t.relation('reviews') }) });
    builder.queryType({
      fields: (t) => ({ users: t.prismaField({ type: ['User'], collection: () => db.orm.User }) }),
    });
    const result = await run(builder.toSchema(), '{ users { reviews { __typename title } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ reviews: [{ __typename: 'PlainBug', title: 'bug1' }] }]);
  });

  it("loads a single-table variant object type's select of a base relation through a relation", async () => {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [PrismaNextPlugin],
      prisma: { client: db.client },
    });
    const task = builder.prismaInterface('Task', {
      select: { owner: true },
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    builder.prismaObject('Bug', {
      interfaces: [task],
      select: { owner: true },
      fields: (t) => ({ ownerEmail: t.string({ resolve: (bug) => bug.owner.email }) }),
    });
    builder.prismaObject('Feature', { interfaces: [task], fields: () => ({}) });
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', { fields: (t) => ({ reviews: t.relation('reviews') }) });
    builder.queryType({
      fields: (t) => ({ users: t.prismaField({ type: ['User'], collection: () => db.orm.User }) }),
    });
    const result = await run(builder.toSchema(), '{ users { reviews { title ownerEmail } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ reviews: [{ title: 'bug1', ownerEmail: email }] }]);
  });

  it("returns a field's select through another plugin's type", async () => {
    // plugin-errors changes the field's type after this plugin's onOutputFieldConfig runs.
    const { builder, feature } = selectBuilder([ErrorsPlugin, PrismaNextPlugin]);
    builder.prismaObject('Note', {
      fields: (t) => ({
        selected: t.field({
          type: feature,
          nullable: true,
          errors: {},
          select: { feature: true },
          resolve: (note) => note.feature,
        }),
      }),
    });
    const result = await run(
      builder.toSchema(),
      '{ notes { selected { ... on NoteSelectedSuccess { data { title } } } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.notes).toEqual([
      { selected: null },
      { selected: { data: { title: 'feat1' } } },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it("builds a field's static select that computes values from them", async () => {
    const { builder } = selectBuilder();
    builder.prismaObject('Note', { fields: (t) => ({ id: t.exposeID('id') }) });
    builder.prismaObject('User', {
      fields: (t) => ({
        championCount: t.int({
          select: { championed: (championed) => ({ total: championed.count() }) },
          resolve: (user) => user.total,
        }),
      }),
    });
    builder.queryField('users', (t) =>
      t.prismaField({ type: ['User'], collection: () => db.orm.User }),
    );
    const result = await run(builder.toSchema(), '{ users { championCount } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([{ championCount: 1 }]);
  });
});

// A relation narrowed to a variant by `type` loads through the base's collection narrowed with
// `.variant()`, which filters and orders by the variant's columns, as a root field of it does.
describe("a relation's query by the columns of the variant it is narrowed to", () => {
  const variantDb = useDatabase(
    contract,
    sql
      .replace(
        "('t2', 'feat1', 'feature', 'u1', NULL, 'u1')",
        "('t2', 'feat1', 'feature', 'u1', NULL, 'u1'), ('t3', 'bug3', 'bug', 'u1', 'low', NULL), ('t4', 'bug4', 'bug', 'u1', 'mid', NULL), ('t5', 'feat5', 'feature', 'u1', NULL, NULL)",
      )
      .replace("('t2', 5, 'f2', 'u1');", "('t2', 5, 'f2', 'u1'), ('t5', 1, 'f5', NULL);"),
  );
  const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
    plugins: [RelayPlugin, PrismaNextPlugin],
    relay: {},
    prisma: { client: variantDb.client },
  });
  builder.prismaObject('Bug', { fields: (t) => ({ id: t.exposeID('id') }) });
  builder.prismaObject('Feature', { fields: (t) => ({ id: t.exposeID('id') }) });
  builder.prismaObject('User', {
    fields: (t) => ({
      bugs: t.relation('tasks', {
        type: 'Bug',
        query: { where: (bug) => bug.severity.in(['high', 'mid']), orderBy: { severity: 'desc' } },
      }),
      features: t.relation('tasks', {
        type: 'Feature',
        args: { min: t.arg.int({ required: true }) },
        query: (args) => ({
          where: (feature) => feature.priority.gte(args.min),
          orderBy: { priority: 'asc' },
        }),
      }),
      highBugs: t.relation('tasks', {
        type: 'Bug',
        query: { where: (bug) => bug.severity.eq('high') },
      }),
      bugPage: t.relatedConnection('tasks', {
        type: 'Bug',
        query: { orderBy: { severity: 'asc' } },
      }),
      featurePage: t.relatedConnection('tasks', {
        type: 'Feature',
        query: { orderBy: { priority: 'desc' } },
      }),
    }),
  });
  builder.queryType({ fields: (t) => ({ users: t.prismaField({ type: ['User'] }) }) });
  const schema = builder.toSchema();

  it('filters and orders a relation', async () => {
    const result = await run(
      schema,
      '{ users { bugs { id } features(min: 0) { id } highBugs { id } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      {
        bugs: [{ id: 't4' }, { id: 't1' }],
        features: [{ id: 't5' }, { id: 't2' }],
        highBugs: [{ id: 't1' }],
      },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('pages a connection in both directions', async () => {
    const page = (field: string, args: string) =>
      run(
        schema,
        `{ users { ${field}(${args}) { edges { node { id } } pageInfo { endCursor startCursor } } } }`,
      );
    const first = await page('bugPage', 'first: 2');
    expect(first.errors).toBeUndefined();
    const [{ bugPage }] = first.data.users;
    expect(bugPage.edges).toEqual([{ node: { id: 't1' } }, { node: { id: 't3' } }]);
    const next = await page('bugPage', `first: 2, after: "${bugPage.pageInfo.endCursor}"`);
    expect(next.data.users[0].bugPage.edges).toEqual([{ node: { id: 't4' } }]);
    const last = await page('featurePage', 'last: 1');
    expect(last.errors).toBeUndefined();
    expect(last.data.users[0].featurePage.edges).toEqual([{ node: { id: 't5' } }]);
  });
});

// The ORM loads such a relation through the base's collection narrowed to the variant.
describe('the query of a relation targeting a variant model, by its own and inherited columns', () => {
  const championDb = useDatabase(
    contract,
    `${sql}
    INSERT INTO task VALUES
      ('t3', 'feat3', 'feature', 'u1', NULL, NULL), ('t4', 'feat2', 'feature', 'u1', NULL, NULL),
      ('t5', 'bug5', 'bug', 'u1', 'low', 'u1');
    INSERT INTO feature VALUES ('t3', 5, 'f3', 'u1'), ('t4', 1, 'f4', 'u1');`,
  );
  const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
    plugins: [RelayPlugin, PrismaNextPlugin],
    relay: {},
    prisma: { client: championDb.client },
  });
  builder.prismaObject('Bug', { fields: (t) => ({ title: t.exposeString('title') }) });
  builder.prismaObject('Feature', { fields: (t) => ({ title: t.exposeString('title') }) });
  builder.prismaObject('User', {
    fields: (t) => ({
      shorthand: t.relation('championed', { query: { where: { title: 'feat1', priority: 5 } } }),
      predicate: t.relation('championed', {
        query: {
          where: (feature, { fns }) => fns.and(feature.title.neq('feat1'), feature.priority.gt(0)),
          orderBy: { title: 'desc' },
        },
      }),
      selectors: t.relation('championed', {
        query: {
          orderBy: [(feature) => feature.priority.asc(), (feature) => feature.title.desc()],
        },
      }),
      page: t.relatedConnection('championed', {
        totalCount: true,
        query: {
          where: (feature) => feature.title.neq('none'),
          orderBy: { priority: 'desc', title: 'asc' },
        },
      }),
      byTitle: t.relatedConnection('championed', { query: { orderBy: { title: 'asc' } } }),
      count: t.relationCount('championed', { query: { where: { title: 'feat3' } } }),
      reviews: t.relation('reviews', {
        query: { where: { title: 'bug1', severity: 'high' }, orderBy: { title: 'asc' } },
      }),
      reviewCount: t.relationCount('reviews'),
      highReviewCount: t.relationCount('reviews', { query: { where: { severity: 'high' } } }),
      aggregates: t.string({
        select: {
          championed: (features) => ({
            top: features.where({ title: 'feat2' }).max('priority'),
            lastTitle: features.max('title'),
          }),
        },
        resolve: (user) => `${user.top} ${user.lastTitle}`,
      }),
      lowBugs: t.stringList({
        select: { tasks: { type: 'Bug', where: { severity: 'low', title: 'bug5' } } },
        resolve: (user) => user.tasks.map((task) => task.title),
      }),
    }),
  });
  builder.queryType({
    fields: (t) => ({
      users: t.prismaField({ type: ['User'] }),
      features: t.prismaField({
        type: ['Feature'],
        query: { where: { title: 'feat1', priority: 5 } },
      }),
    }),
  });
  const schema = builder.toSchema();

  it('filters, orders and aggregates', async () => {
    const result = await run(
      schema,
      `{ users {
        shorthand { title } predicate { title } selectors { title } reviews { title }
        count reviewCount highReviewCount aggregates lowBugs
      } }`,
    );
    expect(result.errors).toBeUndefined();
    expect(result.data.users).toEqual([
      {
        shorthand: [{ title: 'feat1' }],
        predicate: [{ title: 'feat3' }, { title: 'feat2' }],
        selectors: [{ title: 'feat2' }, { title: 'feat3' }, { title: 'feat1' }],
        reviews: [{ title: 'bug1' }],
        count: 1,
        reviewCount: 2,
        highReviewCount: 1,
        aggregates: '1 feat3',
        lowBugs: ['bug5'],
      },
    ]);
    expect(result.statements).toHaveLength(1);
  });

  it('filters a root field of the variant', async () => {
    const result = await run(schema, '{ features { title } }');
    expect(result.errors).toBeUndefined();
    expect(result.data.features).toEqual([{ title: 'feat1' }]);
  });

  it.each([
    ['page', ['feat1', 'feat3', 'feat2']],
    ['byTitle', ['feat1', 'feat2', 'feat3']],
  ])('pages a connection in both directions (%s)', async (field, titles) => {
    const page = async (args: string) => {
      const result = await run(
        schema,
        `{ users { ${field}(${args}) { edges { cursor node { title } } } } }`,
      );
      expect(result.errors).toBeUndefined();
      expect(result.statements).toHaveLength(1);
      return result.data.users[0][field].edges as { cursor: string; node: { title: string } }[];
    };
    const titlesOf = (edges: { node: { title: string } }[]) => edges.map(({ node }) => node.title);
    const first = await page('first: 2');
    expect(titlesOf(first)).toEqual(titles.slice(0, 2));
    expect(titlesOf(await page(`first: 2, after: "${first[1]!.cursor}"`))).toEqual([titles[2]]);
    const last = await page('last: 2');
    expect(titlesOf(last)).toEqual(titles.slice(1));
    expect(titlesOf(await page(`last: 2, before: "${last[0]!.cursor}"`))).toEqual([titles[0]]);
  });

  it('counts the connection', async () => {
    const result = await run(schema, '{ users { page(first: 1) { totalCount } } }');
    expect(result.data.users).toEqual([{ page: { totalCount: 3 } }]);
  });
});

it("updates every row of a variant with Prisma's all()", async () => {
  const updateDb = useDatabase(contract, sql);
  const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
    plugins: [PrismaNextPlugin],
    prisma: { client: updateDb.client },
  });
  builder.prismaObject('Bug', { fields: (t) => ({ title: t.exposeString('title') }) });
  builder.queryType({ fields: (t) => ({ bugs: t.prismaField({ type: ['Bug'] }) }) });
  builder.mutationType({
    fields: (t) => ({
      renameBugs: t.prismaField({
        type: ['Bug'],
        resolve: (bugs) => bugs.where(all()).updateAll({ title: 'renamed' }),
      }),
    }),
  });
  const result = await run(builder.toSchema(), 'mutation { renameBugs { title } }');
  expect(result.errors).toBeUndefined();
  expect(result.data.renameBugs.length).toBeGreaterThan(0);
  expect(new Set(result.data.renameBugs.map((bug: { title: string }) => bug.title))).toEqual(
    new Set(['renamed']),
  );
});

// A query names the fields of every variant, but the ORM selects only the narrowed variant's.
describe('a level narrowed to one variant, queried for the fields of others', () => {
  const variantDb = useDatabase(contract, sql);
  function createVariantSchema(bugSelect: boolean) {
    const { orm } = variantDb.client;
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client: variantDb.client },
    });
    const Task = builder.prismaInterface('Task', {
      fields: (t) => ({ title: t.exposeString('title') }),
    });
    if (bugSelect) {
      builder.prismaObject('Bug', {
        interfaces: [Task],
        select: ['severity'],
        fields: (t) => ({ severity: t.exposeString('severity') }),
      });
    } else {
      builder.prismaObject('Bug', {
        interfaces: [Task],
        fields: (t) => ({ severity: t.exposeString('severity') }),
      });
    }
    builder.prismaObject('Feature', {
      interfaces: [Task],
      fields: (t) => ({ priority: t.exposeInt('priority') }),
    });
    // The types don't take a base's interface for a relation to a variant, though its rows fit it.
    const type = Task as never;
    builder.prismaObject('Note', {
      fields: (t) => ({ feature: t.relation('feature', { type, nullable: true }) }),
    });
    builder.prismaObject('User', {
      fields: (t) => ({
        championed: t.relation('championed', { type }),
        championedPage: t.relatedConnection('championed', { type }),
        reviews: t.relation('reviews', { type }),
        reviewsPage: t.relatedConnection('reviews', { type }),
        championedField: t.field({
          type: [Task],
          select: { championed: true },
          resolve: (user) => user.championed,
        }),
        tasks: t.relation('tasks', { type: Task, query: { orderBy: { id: 'asc' } } }),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        users: t.prismaField({ type: ['User'] }),
        notes: t.prismaField({ type: ['Note'], query: { orderBy: { id: 'asc' } } }),
        features: t.prismaField({
          type: [Task],
          collection: () => orm.Task.variant('feature'),
        }),
        featurePage: t.prismaConnection({
          type: Task,
          collection: () => orm.Task.variant('feature'),
        }),
        featuresFromInfo: t.field({
          type: [Task],
          resolve: async (_root, _args, context, info) =>
            (
              await collectionFromInfo({
                collection: orm.Task.variant('feature'),
                typeName: 'Task',
                context,
                info,
              })
            ).all(),
        }),
      }),
    });
    return builder.toSchema();
  }
  const fragments = '__typename title ... on Bug { severity } ... on Feature { priority }';
  const feature = { __typename: 'Feature', title: 'feat1', priority: 5 };
  const bug = { __typename: 'Bug', title: 'bug1', severity: 'high' };

  it.each([true, false])('loads each relation once (Bug select: %s)', async (bugSelect) => {
    const schema = createVariantSchema(bugSelect);
    for (const [query, expected] of [
      [`{ users { championed { ${fragments} } } }`, { users: [{ championed: [feature] }] }],
      [
        `{ users { championedPage(first: 5) { edges { node { ${fragments} } } } } }`,
        { users: [{ championedPage: { edges: [{ node: feature }] } }] },
      ],
      [`{ users { reviews { ${fragments} } } }`, { users: [{ reviews: [bug] }] }],
      [
        `{ users { reviewsPage(first: 5) { edges { node { ${fragments} } } } } }`,
        { users: [{ reviewsPage: { edges: [{ node: bug }] } }] },
      ],
      [`{ notes { feature { ${fragments} } } }`, { notes: [{ feature: null }, { feature }] }],
      [
        '{ users { championed { __typename title } } }',
        { users: [{ championed: [{ __typename: 'Feature', title: 'feat1' }] }] },
      ],
      [
        `{ users { championedField { ${fragments} } } }`,
        { users: [{ championedField: [feature] }] },
      ],
      [`{ users { tasks { ${fragments} } } }`, { users: [{ tasks: [bug, feature] }] }],
      [`{ features { ${fragments} } }`, { features: [feature] }],
      [
        `{ featurePage(first: 5) { edges { node { ${fragments} } } } }`,
        { featurePage: { edges: [{ node: feature }] } },
      ],
      [`{ featuresFromInfo { ${fragments} } }`, { featuresFromInfo: [feature] }],
    ] as const) {
      const result = await run(schema, query);
      expect.soft(result.errors, query).toBeUndefined();
      expect.soft(result.data, query).toEqual(expected);
      expect.soft(result.statements, query).toHaveLength(1);
    }
  });
});
