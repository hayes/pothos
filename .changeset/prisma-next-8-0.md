---
'@pothos/plugin-prisma-next': minor
---

Support Prisma ORM 8.0, from `8.0.1`, in place of `8.0.0-rc.23`. Follow Prisma's upgrade guides from your release candidate first.

- Support MariaDB, and writes, counts and aggregates on MySQL.
- Load relations to a variant stored in its own table in one query.
- Filter and sort variants by their own and inherited fields.
- Accept a variant's own collection, such as `orm.Bug`.
- Fix fields whose `collection` is narrowed with `variant()` failing when the query selects another variant's fields.
- Reject updating or deleting a variant's rows without a `where` in the types.
- Fix `prismaConnectionHelpers` on MySQL for queries that select only `pageInfo` or cursors.
- Reject MySQL timestamps with more than millisecond precision as connection cursors.
- Require Node.js 24.11 or newer on Node.js 24.
