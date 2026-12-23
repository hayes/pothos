---
'@pothos/plugin-prisma': minor
---

Add a `batchReloadsWithFindMany` option that loads fallback queries with one `findMany` per batch. This avoids a query per row when a client extension adds a filter that Prisma can't batch. Types that define their own `findUnique` still use it.
