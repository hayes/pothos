---
'@pothos/plugin-federation': patch
---

Support `@apollo/subgraph` 2.15 and later. Schemas returned by `toSubGraphSchema` now store `extensions.directives` as an object keyed by directive name instead of a list, because newer versions of `printSubgraphSchema` can't read the list format
