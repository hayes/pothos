---
'@pothos/plugin-prisma-next': minor
---

Support Prisma ORM 8.0 (`8.0.1`) in place of `8.0.0-rc.23`. The peer dependencies on `@prisma/orm-family-sql` and `@prisma/orm-framework` are now `^8.0.1`, so install every `@prisma/orm-*` package from one 8.0 release, with the ranges Prisma's 8.0.1 release notes give for your database. Upgrade an application with Prisma's upgrade guides from your release candidate first.

- A variant's own collection, such as `orm.Bug`, is now accepted wherever its type's collection goes, since Prisma narrows it to the variant's rows.
- `relationCount` and `totalCount` work on MySQL, which now has aggregates.
- Fix the types of `relationCount` and aggregate selections, whose collection had lost the aggregate methods, and of a client whose contract has variants, which the `client` option refused.
