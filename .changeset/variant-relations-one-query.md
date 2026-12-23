---
'@pothos/plugin-prisma-next': minor
---

Improve model inheritance and connections:

- Relations to a variant stored in its own table now load inherited fields and relations in the same query.
- Any `select` can now load a relation to a variant stored in its own table. Some of these threw an error before.
- `where` and `orderBy` accept both a variant's own fields and the fields it inherits, on fields, relations, connections, counts and aggregates.
- Fix a field that returns an interface from a `collection` narrowed with `variant()`, which failed when the query also selected another variant's fields.
- A `where` object in a `query` or `select` no longer accepts a value that can be `undefined`, which Prisma ORM 8.0 throws for.
- A `where` object in a `query` no longer accepts a field the model doesn't have. Before, the types missed it next to a valid field.
- To filter by a variant's fields on a field that returns the interface, narrow and filter in `collection`: `orm.Task.variant('bug').where({ severity: 'high' })`.
- The Collection a field of a variant type receives now needs a `where` before `updateFirst()`, `updateAll()` or `deleteFirst()`. Prisma ORM 8.0 throws without one. To change every row, use `where(all())`, with `all` from your database's package, such as `@prisma/orm-postgres/orm-client`.
- Fix connections ordered by a MySQL `TimestampJsDate` with a precision above 3, which returned the same rows again. They now throw when the schema is built.
