---
'@pothos/plugin-federation': minor
---

Support every Apollo Federation and Connectors directive

- Add options for `@context`, `@fromContext`, `@cacheTag`, `@connect`, and `@source`. Connectors need `@apollo/subgraph` 2.15 or later
- Support `tag` on every type, enum values, and the schema, `external` on objects, `extends` on objects and interfaces, and `provides` on fields that return interfaces or unions
- Support access control, `cost`, and `shareable` options on root types
- Link a later federation version by default when a directive needs one. Schemas that compose with v2.6 still link v2.6
- Only import directives that are used in the built schema, so sub-graphs no longer import directives from other sub-graphs
- Remove the `cost` option for enum values. Composition always rejected it, but using it is now a type error
- `toSubGraphSchema` now always builds the schema twice. Previously, setting `federationDirectives` skipped the first build
