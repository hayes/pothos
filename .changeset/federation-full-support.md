---
'@pothos/plugin-federation': minor
---

Support every Apollo Federation and Connectors directive

- Add options for `@context`, `@fromContext`, `@cacheTag`, `@connect`, and `@source`
- Support `tag` on every type, enum values, and the schema, `external` on objects, `extends` on interfaces, and `provides` on fields that return interfaces or unions
- Support access control, `cost`, and `shareable` options on root types
- Link a later federation version by default when a directive needs one. Schemas that compose with v2.6 still link v2.6
- Remove the `cost` option for enum values, which `@cost` does not support
