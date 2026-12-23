---
'@pothos/plugin-prisma': minor
---

Add a `batchReloadsWithFindMany` option that runs fallback queries as one `findMany` per batch. This avoids a query per row when a client extension adds a filter that Prisma can't batch. Client extensions see these queries as `findMany`. Types that define their own `findUnique` still use it.
