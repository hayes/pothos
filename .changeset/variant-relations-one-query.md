---
'@pothos/plugin-prisma-next': minor
---

Improve model inheritance and connections:

- Relations to a variant stored in its own table now load inherited fields and relations in the same query.
- Any `select` can now load a relation to a variant stored in its own table. Some of these threw an error before.
- `where` and `orderBy` accept both a variant's own fields and the fields it inherits, on fields, relations, connections, counts and aggregates.
- The Collection a field of a variant type receives now needs a `where` before `updateFirst()`, `updateAll()` or `deleteFirst()`. Prisma already threw without one.
- Fix connections ordered by a MySQL `TimestampJsDate` with a precision above 3, which returned the same rows again. They now throw when the schema is built.
