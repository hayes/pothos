---
'@pothos/plugin-directives': patch
---

Fix `getDirectives` from `@graphql-tools/utils` returning a directive twice in most cases where `useGraphQLToolsUnorderedDirectives` is enabled and arguments are omitted or in a different order from the definition. With this option, directives whose definitions are passed to `toSchema` now include most argument defaults in `extensions.directives` and in printed schemas
