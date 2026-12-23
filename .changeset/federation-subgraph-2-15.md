---
'@pothos/plugin-federation': patch
---

Support `@apollo/subgraph` 2.15 and later. These versions require `directives: { useGraphQLToolsUnorderedDirectives: true }` in the builder options, and `toSubGraphSchema` throws an error if it isn't set
