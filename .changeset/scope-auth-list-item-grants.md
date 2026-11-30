---
'@pothos/plugin-scope-auth': minor
---

Make type `grantScopes` behave the same with and without `runScopesOnType`:

- The grants of one item in a list no longer apply to the other items in that list.
- Interface `grantScopes` now run when scopes run on the type, and apply to every field of the objects implementing the interface, not only to fields the interface declares.
- `grantScopes` only runs for fields whose checks could use `$granted`.
- Grants of a field returning nested lists apply to the items of the inner lists.
