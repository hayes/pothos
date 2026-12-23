---
'@pothos/core': patch
'@pothos/plugin-dataloader': patch
'@pothos/plugin-federation': patch
---

Fix infinite recursion when merging schemas with `mergeSchemas` from `@graphql-tools/schema`, by making the `builder` property of refs non-enumerable
