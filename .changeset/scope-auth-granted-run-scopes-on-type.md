---
'@pothos/plugin-scope-auth': patch
---

Fix `$granted` in the `authScopes` of a type that sets `runScopesOnType`. The check in `isTypeOf` looked up grants one path level above the field that returns the object, so the `grantScopes` of that field never matched and the object was refused.
