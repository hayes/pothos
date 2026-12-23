import { readFileSync } from 'node:fs';
import SchemaBuilder from '@pothos/core';
import RelayPlugin from '@pothos/plugin-relay';
import mysql from '@prisma/orm-mysql/runtime';
import { contractFromJson } from '@prisma/orm-mysql/static';
import { graphql } from 'graphql';
import { createConnection } from 'mariadb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import PrismaNextPlugin from '../src';
import type { Contract } from './mysql/contract';

const url = process.env.POTHOS_PRISMA_NEXT_MYSQL_URL;
const contract = contractFromJson<Contract>(
  JSON.parse(readFileSync(new URL('./mysql/contract.json', import.meta.url), 'utf8')),
);

// Prisma's MySQL target is an early preview, so this suite only runs where a server is provided.
describe.skipIf(!url)('MySQL', () => {
  const client = mysql({ contract, url: url ?? 'mysql://unused', verifyContractSignature: false });

  function createSchema() {
    const builder = new SchemaBuilder<{ PrismaContract: Contract }>({
      plugins: [RelayPlugin, PrismaNextPlugin],
      relay: {},
      prisma: { client },
    });
    builder.prismaObject('Author', {
      fields: (t) => ({
        id: t.exposeID('id'),
        name: t.exposeString('name'),
        books: t.relation('books', {
          args: { minPages: t.arg.int() },
          query: (args) => ({
            ...(args.minPages == null
              ? {}
              : { where: (book) => book.pages.gte(args.minPages as number) }),
            orderBy: { id: 'asc' },
          }),
        }),
        bookCount: t.relationCount('books'),
        bookTotals: t.relatedConnection('books', { totalCount: true }),
        bookPages: t.relatedConnection('books', {}),
      }),
    });
    builder.prismaObject('Book', {
      fields: (t) => ({
        id: t.exposeID('id'),
        title: t.exposeString('title'),
        author: t.relation('author'),
      }),
    });
    builder.queryType({
      fields: (t) => ({
        authors: t.prismaField({
          type: ['Author'],
          collection: () => client.orm.Author.orderBy((author) => author.id.asc()),
        }),
        authorPage: t.prismaConnection({
          type: 'Author',
          collection: () => client.orm.Author,
        }),
        authorTotals: t.prismaConnection({
          type: 'Author',
          totalCount: true,
          collection: () => client.orm.Author,
        }),
      }),
    });
    return builder.toSchema();
  }

  beforeAll(async () => {
    const raw = await createConnection((url as string).replace(/^mysql:/, 'mariadb:'));
    await raw.query('DROP TABLE IF EXISTS pothos_next_book, pothos_next_author');
    await raw.query(
      'CREATE TABLE pothos_next_author (id INT PRIMARY KEY, name VARCHAR(255) NOT NULL)',
    );
    await raw.query(`CREATE TABLE pothos_next_book (
      id INT PRIMARY KEY,
      authorId INT NOT NULL,
      title VARCHAR(255) NOT NULL,
      pages INT NOT NULL,
      FOREIGN KEY (authorId) REFERENCES pothos_next_author (id)
    )`);
    await raw.query("INSERT INTO pothos_next_author VALUES (1, 'Ann'), (2, 'Bo')");
    await raw.query(
      "INSERT INTO pothos_next_book VALUES (1, 1, 'A1', 100), (2, 1, 'A2', 300), (3, 2, 'B1', 200)",
    );
    await raw.end();
    await client.connect();
  });

  afterAll(async () => {
    await client.close?.();
  });

  const run = (source: string) => graphql({ schema: createSchema(), source, contextValue: {} });

  it('loads scalars with a relation include and to-one include', async () => {
    const result = await run('{ authors { name books { title author { name } } } }');
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      authors: [
        {
          name: 'Ann',
          books: [
            { title: 'A1', author: { name: 'Ann' } },
            { title: 'A2', author: { name: 'Ann' } },
          ],
        },
        { name: 'Bo', books: [{ title: 'B1', author: { name: 'Bo' } }] },
      ],
    });
  });

  // MySQL joins at most 61 tables, and each alias with its own arguments is a table of the
  // relation's join. Past that, a field reloads its parent.
  it.each([61, 62])('loads %i aliases with different arguments', async (count) => {
    const aliases = Array.from(
      { length: count },
      (_, i) => `b${i}: books(minPages: ${i}) { title }`,
    ).join(' ');
    const result = await run(`{ authors { name ${aliases} } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data?.authors).toMatchObject([
      {
        b0: [{ title: 'A1' }, { title: 'A2' }],
        [`b${count - 1}`]: [{ title: 'A1' }, { title: 'A2' }],
      },
      { b0: [{ title: 'B1' }], [`b${count - 1}`]: [{ title: 'B1' }] },
    ]);
  });

  // The fields the limit refuses reload in batches, each within the limit too.
  it("reloads 123 aliases past the limit within MySQL's join limit", async () => {
    const aliases = Array.from(
      { length: 123 },
      (_, i) => `b${i}: books(minPages: ${i}) { title }`,
    ).join(' ');
    const result = await run(`{ authors { name ${aliases} } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data?.authors).toMatchObject([
      { b0: [{ title: 'A1' }, { title: 'A2' }], b122: [{ title: 'A2' }] },
      { b0: [{ title: 'B1' }], b122: [{ title: 'B1' }] },
    ]);
  });

  it('reloads 92 aliases that each select author within the limit', async () => {
    const aliases = Array.from(
      { length: 92 },
      (_, i) => `b${i}: books(minPages: ${i}) { title author { name } }`,
    ).join(' ');
    const result = await run(`{ authors { name ${aliases} } }`);
    expect(result.errors).toBeUndefined();
    expect(result.data?.authors).toMatchObject([
      {
        b91: [
          { title: 'A1', author: { name: 'Ann' } },
          { title: 'A2', author: { name: 'Ann' } },
        ],
      },
      { b91: [{ title: 'B1', author: { name: 'Bo' } }] },
    ]);
  });

  it('combines independent branches of one relation', async () => {
    const result = await run(
      '{ authors { all: books { title } long: books(minPages: 250) { title } } }',
    );
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      authors: [
        {
          all: [{ title: 'A1' }, { title: 'A2' }],
          long: [{ title: 'A2' }],
        },
        { all: [{ title: 'B1' }], long: [] },
      ],
    });
  });

  it('paginates root and related connections', async () => {
    const result = await run(`{
      authorPage(first: 1) {
        pageInfo { hasNextPage }
        edges { node { name bookPages(first: 1) { edges { node { title } } } } }
      }
    }`);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      authorPage: {
        pageInfo: { hasNextPage: true },
        edges: [
          {
            node: {
              name: 'Ann',
              bookPages: { edges: [{ node: { title: 'A1' } }] },
            },
          },
        ],
      },
    });
  });

  it('counts related rows and connection totals', async () => {
    const result = await run(`{
      authorTotals(first: 1) { totalCount }
      authors { bookCount bookTotals(first: 1) { totalCount edges { node { title } } } }
    }`);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      authorTotals: { totalCount: 2 },
      authors: [
        { bookCount: 2, bookTotals: { totalCount: 2, edges: [{ node: { title: 'A1' } }] } },
        { bookCount: 1, bookTotals: { totalCount: 1, edges: [{ node: { title: 'B1' } }] } },
      ],
    });
  });

  it('pages backward within each parent', async () => {
    const result = await run(`{
      authors { bookPages(last: 1) { edges { node { title } } pageInfo { hasPreviousPage } } }
    }`);
    expect(result.errors).toBeUndefined();
    expect(result.data).toEqual({
      authors: [
        { bookPages: { edges: [{ node: { title: 'A2' } }], pageInfo: { hasPreviousPage: true } } },
        { bookPages: { edges: [{ node: { title: 'B1' } }], pageInfo: { hasPreviousPage: false } } },
      ],
    });
  });
});
