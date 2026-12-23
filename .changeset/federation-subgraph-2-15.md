---
'@pothos/plugin-federation': patch
---

Support `@apollo/subgraph` 2.15 and later. Builders that use the federation plugin now store `extensions.directives` as an object keyed by directive name instead of a list (as if `useGraphQLToolsUnorderedDirectives` was set), because newer versions of `@apollo/subgraph` can't read the list format
