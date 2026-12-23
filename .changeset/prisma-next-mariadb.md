---
'@pothos/plugin-prisma-next': minor
---

Support MariaDB, and pick up two behavior changes from Prisma ORM 8.0:

- MariaDB works through Prisma's Early Access `@prisma/orm-mariadb` package.
- An `undefined` value in a `where` now throws instead of being ignored. Leave the filter out, or use Prisma's `optionalFilters()` in a `collection`.
- `Decimal` columns on PostgreSQL and MySQL now read as a `BigNumber` instead of a string, so `t.exposeString` no longer accepts them. Declare the column as `Decimal(as: string)` to keep reading text.
