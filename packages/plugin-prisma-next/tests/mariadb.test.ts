import { readFileSync } from 'node:fs';
import SchemaBuilder from '@pothos/core';
import RelayPlugin from '@pothos/plugin-relay';
import mariadb from '@prisma/orm-mariadb/runtime';
import { contractFromJson } from '@prisma/orm-mariadb/static';
import { describe } from 'vitest';
import PrismaNextPlugin, { prismaConnectionHelpers } from '../src';
import { countStatements, defineLibraryTests } from './fixtures/library-tests';
import type { Contract } from './mariadb/contract';

const url = process.env.POTHOS_PRISMA_NEXT_MARIADB_URL;
const contract = contractFromJson<Contract>(
  JSON.parse(readFileSync(new URL('./mariadb/contract.json', import.meta.url), 'utf8')),
);

// Runs only where a server is provided.
describe.skipIf(!url)('MariaDB', () => {
  const client = mariadb({
    contract,
    url: url ?? 'mariadb://unused',
    verifyContractSignature: false,
    middleware: [countStatements],
  });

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
    const Book = builder.prismaObject('Book', {
      fields: (t) => ({
        id: t.exposeID('id'),
        title: t.exposeString('title'),
        author: t.relation('author'),
      }),
    });
    const bookHelpers = prismaConnectionHelpers(builder, 'Book', {});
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
        loadedBooks: t.connection({
          type: Book,
          resolve: async (_root, args, ctx, info) =>
            bookHelpers.resolve(
              await bookHelpers.load(client.orm.Book, args, ctx, info),
              args,
              ctx,
            ),
        }),
      }),
    });
    builder.mutationType({
      fields: (t) => ({
        createAuthor: t.prismaField({
          type: 'Author',
          args: { id: t.arg.int({ required: true }), name: t.arg.string({ required: true }) },
          resolve: (authors, _root, args) => authors.create({ id: args.id, name: args.name }),
        }),
        renameAuthor: t.prismaField({
          type: 'Author',
          nullable: true,
          args: { id: t.arg.int({ required: true }), name: t.arg.string({ required: true }) },
          resolve: (authors, _root, args) =>
            authors.where({ id: args.id }).updateFirst({ name: args.name }),
        }),
        deleteAuthor: t.prismaField({
          type: 'Author',
          nullable: true,
          args: { id: t.arg.int({ required: true }) },
          resolve: (authors, _root, args) => authors.where({ id: args.id }).deleteFirst(),
        }),
      }),
    });
    return builder.toSchema();
  }

  // Prisma loads each relation in its own statement on MariaDB.
  defineLibraryTests({ url, client, createSchema, relationStatements: 3 });
});
