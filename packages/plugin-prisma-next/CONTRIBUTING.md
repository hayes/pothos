# Contributing to the Prisma Next plugin

Notes for changing this package. The repository's `CONTRIBUTING.md` covers the rest.

## Runtime checks

Don't add runtime checks for things the types already enforce, such as model keys, relation
names, option shapes or which plugins are loaded. Don't write tests that pass ill-typed values with
`as never` to reach a check like that. A stub that matches the types must work.

Check at runtime only:

- input from API clients, such as cursors, node IDs and arguments;
- rules the types can't express or that depend on runtime values, such as a reload of a model
  without a key, the values callbacks return, or a client that doesn't match the contract;
- a mistake that would otherwise return wrong data for well-typed code. Report that as a hole in
  the types as well.

## Errors

Pick the error class by who has to act on it:

- **The developer, while the schema is built:** `PothosSchemaError`, with the detail in its
  message.
- **The API client, for bad input:** `PothosValidationError`, with a message that is safe to show:
  no model or column names, and nothing the client sent, such as `Invalid cursor.` for a bad cursor.
- **The developer, during a request:** `InternalError`. Clients see `Unexpected error.`. Pass the
  detail to its constructor, without row values. It ends up on `cause`.

`PothosSchemaError` and `PothosValidationError` extend `GraphQLError`, so servers that mask errors,
such as GraphQL Yoga, still send their messages to the client. A check that runs both at build time
and during a request throws `PothosSchemaError`. Request-time code calls it through `checkReturned`
(`utils/errors.ts`), which rethrows it as `InternalError`.

Don't catch or wrap errors from the ORM or from application callbacks, and don't classify database
errors by SQLSTATE. `InternalError` is only for checks the plugin itself makes.

## Running the tests

Most tests use SQLite files and need nothing else. `tests/postgres.test.ts`,
`tests/postgres-junction.test.ts` and `tests/namespaces.test.ts` need PostgreSQL 15 or later at
`postgresql://prisma:prisma@localhost:5456/prisma_next`, or at `POTHOS_PRISMA_NEXT_DATABASE_URL`,
and fail without it. They create and drop their own tables and schemas. `tests/mysql.test.ts` and
`tests/mariadb.test.ts` run only when `POTHOS_PRISMA_NEXT_MYSQL_URL` and
`POTHOS_PRISMA_NEXT_MARIADB_URL` are set, as they are in CI.

The repository's `docker-compose.yml` starts all three databases. From the repository root:

```sh
docker compose up -d prisma-next-postgres prisma-next-mysql prisma-next-mariadb
```

Then, from this package's directory, run the suite without and with MySQL and MariaDB:

```sh
pnpm vitest --run

export POTHOS_PRISMA_NEXT_MYSQL_URL='mysql://root:prisma@localhost:5478/prisma_next?allowPublicKeyRetrieval=true'
export POTHOS_PRISMA_NEXT_MARIADB_URL='mariadb://root:prisma@localhost:5479/prisma_next'
pnpm vitest --run
```

The MySQL and MariaDB servers take a few seconds to accept connections after they start.

## Type checks

`pnpm type` checks the package and its type tests (`tests/types/*.test-d.ts`) with the
repository's TypeScript. The plugin's types also have to work on older compilers, so run
`pnpm type:compat` after changing anything in `src/types/` or the type tests. It checks the same
projects with TypeScript 5.9 and 6.0, whose inference and error messages differ from TypeScript 7.
