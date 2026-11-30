---
'@pothos/plugin-scope-auth': minor
---

Make type `grantScopes` behave the same with and without `runScopesOnType`:

- The grants of one item in a list no longer apply to the other items in that list.
- Interface `grantScopes` now run when `runScopesOnType` is set on the interface, the object or the builder, and apply to every field of the objects implementing the interface, not only to fields the interface declares.
- A type's grants no longer satisfy its own `authScopes` or its interfaces'. They did when another field of the object had run first.
- With `runScopesOnType`, grants of a parent object or the Query type no longer satisfy a type's `$granted` checks, as without it.
- Without `runScopesOnType`, type `grantScopes` only run for fields whose `authScopes` or `withAuth` use `$granted` or are functions.
- Grants of a field returning nested lists apply to the items of the inner lists.
- Type `grantScopes` run once per object in each root field. With a `pothosScopeAuthParent` that returns new objects, they ran once per field.
- `ResolveStep['run']` gets the value GraphQL passed as a new last argument.
