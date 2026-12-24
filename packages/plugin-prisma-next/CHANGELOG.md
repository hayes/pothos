# @pothos/plugin-prisma-next

## 0.2.0

### Minor Changes

- 1714f57: Support Prisma ORM 8, from `8.0.1`, in place of `8.0.0-rc.23`. Follow Prisma's upgrade guides from your release candidate first.
  - Support MariaDB, and writes, counts and aggregates on MySQL.
  - Load relations to a variant stored in its own table in one query.
  - Filter and sort variants by their own and inherited fields.
  - Accept a variant's own collection, such as `orm.Bug`.
  - Fix fields whose `collection` is narrowed with `variant()` failing when the query selects another variant's fields.
  - Reject updating or deleting a variant's rows without a `where` in the types.
  - Fix `prismaConnectionHelpers` on MySQL for queries that select only `pageInfo` or cursors.
  - Reject MySQL timestamps with more than millisecond precision as connection cursors.
  - Require Node.js 24.11 or newer on Node.js 24.

### Patch Changes

- @pothos/selection-mapper@0.3.1

## 0.1.3

### Patch Changes

- Updated dependencies [3f99569]
  - @pothos/selection-mapper@0.3.1

## 0.1.2

### Patch Changes

- a6a08f0: Add `extendFieldBuilder` for plugins that derive field builders, such as `withAuth`. ORM field builders now keep their type-specific state through `withAuth`. Upgrade these packages together with `@pothos/plugin-scope-auth`.
  - @pothos/selection-mapper@0.3.0

## 0.1.1

### Patch Changes

- Updated dependencies [b9fd6f2]
  - @pothos/selection-mapper@0.3.0

## 0.1.0

### Minor Changes

- 8686c06: Initial release of `@pothos/plugin-prisma-next`, a Pothos plugin for the Prisma ORM 8 SQL collection client.

### Patch Changes

- Updated dependencies [f42670b]
- Updated dependencies [8686c06]
- Updated dependencies [9fbe606]
- Updated dependencies [c2fa676]
  - @pothos/selection-mapper@0.2.0
