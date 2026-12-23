// Which timestamp columns connections and node IDs accept, by the codecs of each database's client.
// Clients connect on their first query, so building needs no database.
import { readFileSync } from 'node:fs';
import SchemaBuilder from '@pothos/core';
import RelayPlugin from '@pothos/plugin-relay';
import mariadb from '@prisma/orm-mariadb/runtime';
import mysql from '@prisma/orm-mysql/runtime';
import postgres from '@prisma/orm-postgres/runtime';
import sqlite from '@prisma/orm-sqlite/runtime';
import { describe, expect, it } from 'vitest';
import PrismaNextPlugin, { type AnyContract, prismaConnectionHelpers } from '../src';

const databases = {
  postgres: {
    contract: './postgres/contract.json',
    model: 'Entry',
    client: (contract: never) => postgres({ contract, url: 'postgres://unused' }),
  },
  mysql: {
    contract: './mysql/contract.json',
    model: 'Book',
    client: (contract: never) => mysql({ contract, url: 'mysql://unused' }),
  },
  mariadb: {
    contract: './mariadb/contract.json',
    model: 'Book',
    client: (contract: never) => mariadb({ contract, url: 'mariadb://unused' }),
  },
  sqlite: {
    contract: './fixtures/sample-contract.json',
    model: 'Post',
    client: (contract: never) => sqlite({ contract, path: ':memory:' }),
  },
};

/** A builder for `database`'s contract with an `at` column of the given type added to `model`. */
function builderWith(
  database: keyof typeof databases,
  dataType: string,
  codecId: string,
  precision: number | undefined,
) {
  const { contract: path, model, client } = databases[database];
  const contract = JSON.parse(readFileSync(new URL(path, import.meta.url), 'utf8'));
  const type = { codecId, ...(precision === undefined ? {} : { typeParams: { precision } }) };
  const namespace = Object.keys(contract.domain.namespaces).find(
    (key) => contract.domain.namespaces[key].models[model],
  )!;
  const definition = contract.domain.namespaces[namespace].models[model];
  definition.fields.at = { nullable: false, type: { kind: 'scalar', ...type } };
  definition.storage.fields.at = { column: 'at' };
  const { namespaceId, table } = definition.storage;
  contract.storage.namespaces[namespaceId].entries.table[table].columns.at = {
    dataType,
    nullable: false,
    ...type,
  };
  const builder = new SchemaBuilder<{ PrismaContract: AnyContract }>({
    plugins: [RelayPlugin, PrismaNextPlugin],
    relay: {},
    prisma: { client: client(contract as never) as never },
  });
  return { builder, model };
}

describe('timestamp cursors', () => {
  it.each([
    ['postgres', 'pg/timestamptz', 'pg/timestamptz-date@1', undefined, true],
    ['postgres', 'pg/timestamptz', 'pg/timestamptz-date@1', 6, true],
    ['postgres', 'pg/timestamptz', 'pg/timestamptz-date@1', 3, false],
    ['postgres', 'pg/timestamp', 'pg/timestamp-date@1', 6, true],
    ['postgres', 'pg/timestamp', 'pg/timestamp-date@1', 3, false],
    ['postgres', 'pg/timestamptz', 'pg/timestamptz-temporal@1', 6, false],
    ['postgres', 'pg/timestamptz', 'pg/timestamptz-string@1', 6, false],
    ['mysql', 'mysql/datetime', 'mysql/datetime@1', 6, true],
    ['mysql', 'mysql/datetime', 'mysql/datetime@1', 3, false],
    ['mysql', 'mysql/timestamp', 'mysql/timestamp-date@1', 6, true],
    ['mysql', 'mysql/timestamp', 'mysql/timestamp-date@1', 3, false],
    ['mysql', 'mysql/timestamp', 'mysql/timestamp-date@1', undefined, false],
    ['mysql', 'mysql/datetime', 'mysql/datetime-temporal@1', 6, false],
    ['mariadb', 'mysql/timestamp', 'mysql/timestamp-date@1', 6, true],
    ['mariadb', 'mysql/timestamp', 'mysql/timestamp-date@1', 3, false],
    ['sqlite', 'sqlite/datetime', 'sqlite/datetime@1', undefined, false],
  ] as const)('%s: %s read by %s with precision %s is rejected: %s', (database, dataType, codecId, precision, rejected) => {
    const { builder, model } = builderWith(database, dataType, codecId, precision);
    const page = () =>
      prismaConnectionHelpers(builder, model as never, {
        query: { orderBy: { at: 'asc' } as never },
      });
    const node = () =>
      builder.prismaNode(
        model as never,
        { id: { field: ['at', 'id'] }, fields: () => ({}) } as never,
      );
    if (rejected) {
      expect(page).toThrow(/\.at' .*DateTime\(as: temporal\)/);
      expect(node).toThrow(/can't use this id\.field: .*DateTime\(as: temporal\)/);
    } else {
      expect(page).not.toThrow();
      expect(node).not.toThrow();
    }
  });
});
