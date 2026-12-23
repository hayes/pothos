---
'@pothos/plugin-federation': minor
---

Add options for the remaining Apollo Federation directives

- Add options for `@context` (`federationContext`), `@fromContext`, and `@cacheTag`
- Support `tag` on every type, enum values, and the schema, and `provides` on fields that return interfaces or unions
- Support access control, `cost`, and `shareable` options on root types
- Link a later federation version by default when a directive needs one. Schemas that compose with v2.6 still link v2.6
- Sub-graphs only link the federation version needed for their own directives
- Deprecate the `cost` option for enum values, which composition always rejects
- `toSubGraphSchema` now always builds the schema twice. Previously, setting `federationDirectives` skipped the first build
