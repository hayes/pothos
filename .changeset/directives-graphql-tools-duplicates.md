---
'@pothos/plugin-directives': patch
---

Fix `getDirectives` from `@graphql-tools/utils` returning a directive twice when `useGraphQLToolsUnorderedDirectives` is enabled and arguments are omitted or passed in a different order from the directive definition. Directives that omit an argument with a default are now printed with that default
