# Change Log

## 4.18.2

### Patch Changes

- f85a156: Run the `onClose` callback of `mapAsyncIterator` as soon as `return()` is called, instead of after the source has closed, so it can abort an async generator that is waiting for an event
- c245d31: Fix infinite recursion when merging schemas with `mergeSchemas` from `@graphql-tools/schema`, by making the `builder` property of refs non-enumerable

## 4.18.1

### Patch Changes

- f110ba2: Fix slow schema builds when input types are reused across many fields. plugin-validation now shares its input type mappings between fields, and `mapInputFields` reuses its filtered results across calls that share a cache and skips rebuilding field configs for input types it has already mapped. This also speeds up plugin-relay, plugin-zod and plugin-prisma-utils.

## 4.18.0

### Minor Changes

- a6a08f0: Add `extendFieldBuilder` for plugins that derive field builders, such as `withAuth`. ORM field builders now keep their type-specific state through `withAuth`. Upgrade these packages together with `@pothos/plugin-scope-auth`.

## 4.17.0

### Minor Changes

- a62d1fc: Add `mapAsyncIterator` to map async iterator values without delaying cancellation while a read is pending.

## 4.16.0

### Minor Changes

- d0f9b1b: Allow union `types` to be a record whose keys `resolveType` returns, and add a `StrictResolveType` schema types option that limits `unionType` and `loadableUnion` members to a record or names, and their `resolveType` to members. `@pothos/core` now requires TypeScript 5.4 or later.

## 4.15.1

### Patch Changes

- d0a521b: Preserve lazy enum values supplied by plugin configuration hooks on GraphQL 17.

## 4.15.0

### Minor Changes

- da938c5: - Compute recursive input mapping reachability to a fixed point so mapped fields reachable only through a cycle are no longer pruned
  - Correct the input and output types on the ref returned by `scalarType`, which were swapped relative to the scalar's `Input`/`Output` shapes
  - Normalize refs (and promises of refs) returned from an interface `resolveType` to type names, as the union path already did
  - Type the fourth argument of an interface `resolveType` callback as `GraphQLInterfaceType` instead of `GraphQLUnionType`
  - Honor the `name` option when implementing an interface ref
  - Keep heterogeneous TypeScript enum members whose string value happens to name a numeric member
  - Omit arguments removed by `onInputFieldConfig` from the `config.args` passed to resolver wrappers
  - Preserve `specifiedByURL` on imported scalars, and accept it as a `scalarType` option. **This changes the printed schema and introspection**: a scalar imported with `addScalarType` that carries a specification URL (many `graphql-scalars` exports do, such as `EmailAddressResolver`) now prints as `scalar EmailAddress @specifiedBy(url: "…")` and reports that URL through introspection, where both were previously absent. Expect SDL snapshot tests and schema-diff checks to register the addition.
  - Make the no-`Buffer` `encodeBase64`/`decodeBase64` fallback UTF-8 safe, including preserving a leading BOM
  - Build separate field and argument configs for inherited interface fields. Plugin hooks and
    resolver wrappers receive the owning type in `parentType` and the original interface in the new
    `declaringType` property. Field `kind` and `graphqlKind` retain the declaring field builder's kind.
    Hooks now run for each declaration and owner pair. Plugins generating shared interface output
    types must use `declaringType ?? parentType` for type identity, while owner-specific policies
    should use `parentType`. Unwrapped default field resolvers remain unset in the GraphQL schema.
  - Keep default field registrations separate from local declarations. Local fields, including inherited
    interface fields and fields added after a schema build, take precedence without duplicate-field errors.

## 4.14.0

### Minor Changes

- 0c7565a: Selections can be built by async callbacks. New `AsyncSelections` flag in the schema types, off by
  default.
  - `AsyncSelections: true` widens what the selection callbacks accept: a field's `select` function,
    a relation `query` callback, a `relationCount` / `relatedCount` `where` callback, and the
    `select` / `query` callbacks of `prismaConnectionHelpers` and `drizzleConnectionHelpers` may all
    return promises. Without the flag they are typed as synchronous and an async callback is a type
    error, which is what the prisma plugin needed: it accepted an async `select` and silently
    dropped the selection it resolved to.
  - The plugins still build one query. Callbacks start in the same tick, and what they return is
    merged after every synchronous selection, in document order. Async argument mappers (such as the
    validation plugin's) are awaited before the field's `select` runs. Synchronous selection planning
    remains synchronous and does not create promises solely to support async callbacks.
  - Inside an async `select`, `await` the result of `nestedSelection` before adding it to the
    selection. A `select` that returns while a nested selection it started is still pending throws,
    naming the field.
  - Everything the plugins generate settles its plan before your resolver runs, so a schema built
    only from `t.relation`, `t.relationCount` / `t.relatedCount`, `t.prismaField` /
    `t.drizzleField`, `t.prismaConnection` / `t.drizzleConnection` and `t.relatedConnection` can
    turn the flag on and change nothing else. The `query()` builder handed to a `drizzleField` or
    `drizzleConnection` resolver never returns a promise for the same reason.
  - The places where your own code asks for a query or a selection are the ones to audit:
    `queryFromInfo` (prisma), a connection helper's `getQuery` (both plugins), `nestedSelection`,
    and `mergeNestedSelection`. `queryFromInfo` and `getQuery` build the query synchronously and
    take an `awaitSelections` option; pass `awaitSelections: true` to get a `MaybePromise` and
    `await` it. A call that did not ask for a promise throws, naming the option and what the call
    was building — `queryFromInfo` the field, `getQuery` the connection's model or table, which is
    as much as it is given — rather than returning one where the declared type said there was none:
    a promise spread into a prisma or drizzle call is one unusable key and no type error. Two things
    make the query async. One is a selection beneath the field, which is a property of the document
    rather than of the call site. The other is the helper's own `select` or `query` callback: an
    async one makes `getQuery` throw for a fully synchronous document, since it is the helper's own
    callback that has not settled. The return type follows the option's literal type, so the default
    keeps the plain query; a non-literal `boolean` gets the `MaybePromise`, since the call cannot
    rely on the synchronous type either.
  - A selection passed to drizzle's `query()` comes first, as it does for `queryFromInfo`: a
    relation the document also plans with other arguments loads on its own.

- 1358f71: Cursors and node ids round trip for the column types a key holds — numbers, strings, bigints,
  dates, booleans, decimals and byte arrays — and compound cursors are encoded with per-part type tags so
  every value in one keeps its type, including booleans in Prisma compound unique keys.

  A compound cursor was a plain JSON array of the raw values in the prisma plugin. That throws
  outright on a bigint, so a connection whose cursor is a `@@id` or `@@unique` containing a `BigInt`
  column failed on every edge of every page; it wrote a `DateTime` out as an ISO string that came
  back as a string, so the millisecond a row was created on was gone by the time the value reached
  the query; and it wrote a `Bytes` column out as the JSON form of a buffer. Every part now carries
  its own type tag. The drizzle plugin already tagged each part; what changes there is that a
  compound cursor can hold bytes, a decimal and a JSON value there too.

  A null cursor value now round trips in both plugins. The prisma plugin threw "Unsupported cursor
  type object" while building the edge of a single value cursor, so a connection whose cursor names a
  nullable column failed the whole page rather than only a request that paged from that row; `Json`
  and `Bytes` values could not be written there either. The drizzle plugin wrote the string `null`,
  which is not a value the cursor format can hold, so the cursor came back as "Invalid cursor" the
  moment a client paged from that edge. Both now write a null as a tagged chunk and read it back as
  `null`.

  Cursors issued before this release still parse, in both plugins, to the same values they always
  did. That legacy handling is deprecated and is removed in the next major. The `GPC:` and `DC:`
  prefixes are unchanged, so only compound cursors are written differently; a single value cursor is
  byte for byte what it was, apart from the null that neither plugin could write usefully. A single
  value string cursor also no longer loses everything after the first newline it contains.

  Other values that did not survive a round trip:
  - A cursor value on a float, real or `Decimal` column, in both plugins. It was read back with
    `parseInt`, which truncates `1.75` to `1` and reads a large number's `1e+21` as `1`, so the page
    resumed from the wrong row.
  - A prisma node id built from a `DateTime` field. It was serialized with `String(date)`, whose
    format carries no milliseconds, so `findUnique` looked for a row a fraction of a second before
    the real one and the node resolved as not found. Ids already handed out in the old format still
    parse. A drizzle node id built from a date column had the mirror problem on the way back: `new
Date` was given the epoch milliseconds the serializer writes as a string, which is not a format
    it parses, so every such id resolved as an Invalid Date.
  - A prisma node id built from a `Bytes` field. The base64 case was spelled `Byte`, which is not
    what the datamodel calls the type, so the value was serialized as `String(bytes)` (the bytes
    separated by commas) and parsed back as that string.
  - A drizzle node id built by `builder.drizzleNode` with an `id.column` that is not the table's
    primary key. The id was parsed back into a record keyed by the database column name, while the
    serializer wrote, and the model loader reads, the typescript name; the loaded rows were then
    matched back to the ids they were loaded for by primary key, which such a record does not carry.
    Such a node now loads.
  - A prisma compound node id (a `@@id` or `@@unique` used as `id.field`). It passed the field's
    `kind` (always `scalar`) where the type was wanted, so a `Json` or `Bytes` part was written as
    `String(value)` and could not be read back. Each part is now serialized by its scalar type, as
    the parser already read them.

  Two paging fixes that go with them:
  - A connection asked for `last: 0` pages backwards in both plugins, as any other `last` does. `0`
    was read as "no `last` given", so the query took rows forwards and `pageInfo` came back as
    though the request had been a forward page: `hasNextPage` true and `hasPreviousPage` false on a
    non-empty connection.
  - A prisma compound cursor carrying the wrong number of values is rejected with a validation error
    naming both counts, rather than building a query with a missing key (or silently dropping an
    extra one) for prisma to reject. The drizzle plugin already checked this.

  The tagging itself lives in `@pothos/core` (`encodeCursorChunk`, `encodeCursorTuple` and
  `decodeCursorChunk`, alongside `encodeBase64Bytes` / `decodeBase64Bytes`) rather than being written
  out once per plugin.

## 4.13.1

### Patch Changes

- 76e06e7: Rebuild with TypeScript 7. Source files now use explicit `.js` import extensions (enforced by
  lint) instead of adding them during the build, and declaration files are emitted by TypeScript
  7's compiler. Published output is functionally unchanged.

## 4.13.0

### Minor Changes

- 044520d: Support graphql 17 alongside graphql 16. Peer dependency ranges now accept `^16.10.0 || ^17.0.0`,
  and the library source compiles against both majors. graphql 17 changed a handful of types that
  Pothos touches: `GraphQLNonNull<T>` is now constrained to nullable types, `GraphQLResolveInfo['variableValues']`
  became `{ sources, coerced }` (consumed by the complexity plugin via `getArgumentValues`), and
  `GraphQLArgument` is no longer assignable to `GraphQLField`. Each is handled in a version-agnostic
  way, with a runtime version branch only where the `variableValues` shape genuinely differs.

  graphql 17 also moved incremental delivery (`@defer`/`@stream`) out of the stable `execute`, which
  now throws on any schema that declares those directives. `@pothos/test-utils` gains a version-aware
  `execute` helper that routes through `experimentalExecuteIncrementally` on 17 and collapses the
  incremental payloads back into a single result, so defer/stream-aware query planning in the prisma
  and drizzle plugins is validated identically on both majors.

  `scalarType` now accepts graphql 17's modern coercion hooks — `coerceOutputValue`, `coerceInputValue`,
  `coerceInputLiteral`, and `valueToLiteral` — alongside the existing `serialize`/`parseValue`/`parseLiteral`.
  These are consulted only on graphql 17+ (graphql 16 continues to use `serialize`/`parseValue`/`parseLiteral`);
  per graphql's constructor, `coerceInputLiteral` must be paired with `coerceInputValue`. `serialize` is
  now optional when `coerceOutputValue` is provided instead (one of the two is required for output).

## 4.12.0

### Minor Changes

- 100f5f2: update inferred type of t.listRef from Array<T> to Iterable<T>

## 4.11.0

### Minor Changes

- 5b29d51: Add support for adding astNodes to types, fields, and enum values

## 4.10.1

### Patch Changes

- 83794c3: Allow declaration merging for `UserSchemaTypes.Scalars` from plugins.

## 4.10.0

### Minor Changes

- 29ae6ed: Add plugin hook for handling argMapping errors

## 4.9.1

### Patch Changes

- 3403c66: update dependencies

## 4.9.0

### Minor Changes

- 689accd: Fix arg mapping for nested lists

## 4.8.1

### Patch Changes

- bc270c3: Make a few more classes extendable by plugins

## 4.8.0

### Minor Changes

- cb6a23a: Allow plugins to extend implementable refs

## 4.7.3

### Patch Changes

- 517b559: Improve types when replace resolve definitions

## 4.7.2

### Patch Changes

- 86e1ee2: Fix async iterable compatability with older ts versions

## 4.7.1

### Patch Changes

- f7f8c25: Add fix for AsyncIterable when ts target is <es2018

## 4.7.0

### Minor Changes

- c723a2a: Improve typing for iterables and asyncIterables in list fields

## 4.6.3

### Patch Changes

- 1622740: update dependencies

## 4.6.2

### Patch Changes

- cd7f309: Update dependencies

## 4.6.1

### Patch Changes

- bbac0e2: fix incorrect constructor args for InputFieldBuilder

## 4.6.0

### Minor Changes

- c306fd7: Support adding 'Subscription', 'Query', and 'Mutation' as non-root objects when using custom names for root types

## 4.5.1

### Patch Changes

- d874bce: Improve inference of multiple interfaces

## 4.5.0

### Minor Changes

- 9cfb6a7: cache input mappings accross resolvers to reduce memory ussage in large schemas

## 4.4.1

### Patch Changes

- 28ce7ff: Improve build times for complex schemas with input mappers

## 4.4.0

### Minor Changes

- 456da16: Add support for custom names on Root types

## 4.3.0

### Minor Changes

- e6ca3fa: Fix a couple incorrect generics in plugin system types

## 4.2.0

### Minor Changes

- 8219539: Add proper typeing for isOneOf option on builder.inputType

## 4.1.0

### Minor Changes

- 27af377: replace eslint and prettier with biome

## 4.0.2

### Patch Changes

- 777f6de: Add builder.$inferSchemaTypes

## 4.0.1

### Patch Changes

- 9bd203e: Fix graphql peer dependency version to match documented minumum version

## 4.0.0

### Major Changes

- 29841a8: Release Pothos v4 🎉 see https://pothos-graphql.dev/docs/migrations/v4 for more details

### Patch Changes

- c1e6dcb: update readmes

## 4.0.0-next.1

### Patch Changes

- update readmes

## 4.0.0-next.0

### Major Changes

- 29841a8: Release Pothos v4 🎉 see https://pothos-graphql.dev/docs/migrations/v4 for more details

## 3.41.2

### Patch Changes

- 1ecea46: revert accidental pinning of graphql peer dependency

## 3.41.1

### Patch Changes

- f763170: Add delete method to context caches

## 3.41.0

### Minor Changes

- 0d3778a: Allow inputRef to define inputs without normalization via builder.inputRef<Type,
  false>(...)

## 3.40.1

### Patch Changes

- 0f5cfa9: Fix bug when decoding lists of global IDs with null items

## 3.40.0

### Minor Changes

- 41fe7d4: Make options optional when registering existing scalars/types

## 3.39.0

### Minor Changes

- 1483e74: PothosError now extends GraphQL error

## 3.38.0

### Minor Changes

- 22d1426a: Support for adding type mappings in SchemaTypes for Input objects

## 3.37.0

### Minor Changes

- f8fb4e6b: Add support for $inferType and $inferInput helpers on Refs

## 3.36.0

### Minor Changes

- 96ba1822: Improve validation for global IDs

## 3.35.0

### Minor Changes

- b83e671b: Add isOneOf option for input type. this adds @oneOf directive, but does not currently
  affect the typescript type for the input

### Patch Changes

- c123a285: If available, prefer Buffer over btoa/atob for encoding and decoding cursor strings
  to/from base64.

## 3.34.0

### Minor Changes

- f0247390: Add isOneOf option for input type. this adds @oneOf directive, but does not currently
  affect the typescript type for the input

## 3.33.1

### Patch Changes

- 6f155d82: Improve normalization of input types so that objects with functions are not normalized

## 3.33.0

### Minor Changes

- c7756128: Improve typing for t.expose methods when strict mode is disabled

## 3.32.1

### Patch Changes

- adc2d33d: Fix inputRefs when using any as scalar type

## 3.32.0

### Minor Changes

- be23f48d: Fix issue with inputRef not serializing symbols correctly

## 3.31.2

### Patch Changes

- bd22a282: revert improved inference for inputRef.implement

## 3.31.1

### Patch Changes

- 425435af: Improve typing of inputRefs and fix incorrectly normalized function properties of
  inputRef types

## 3.31.0

### Minor Changes

- 664e794c: Fixed a couple bugs related to how types are defined for inputRefs

### Patch Changes

- 5d3f7b97: Fix the EmptyToOptional utility type when strict mode is disabled

## 3.30.0

### Minor Changes

- 013acf2c: Ability to configure meta (description, deprecationReason, extensions) for TS-based enum
  types

### Patch Changes

- 4c6bc638: Add provinance to npm releases

## 3.29.0

### Minor Changes

- f9b0e2eb: Add onPrepare hook to buildCache

## 3.28.0

### Minor Changes

- e8d75349: - allow connection fields (edges / pageInfo) to be promises
  - add completeValue helper to core for unwrapping MaybePromise values
  - set nodes as null if edges is null and the field permits a null return

## 3.27.1

### Patch Changes

- f2259558: Fix duplicate interfaces when building a schema multiple times

## 3.27.0

### Minor Changes

- 42bf6190: Allow unionType to receive types as a thunk

## 3.26.0

### Minor Changes

- ec411ea1: Allow / unwrap Promises in "expose" type fields

## 3.25.0

### Minor Changes

- bf0385ae: Add new PothosError classes

## 3.24.1

### Patch Changes

- 3021b43a: Fix an issue with detecting field nullability caused by an incorrrectly distributed type

## 3.24.0

### Minor Changes

- c3db3bcd: Enable adding interfaces to connections and edges

### Patch Changes

- fd08a9d9: allow readonly lists to be exposed and improve inference of t.expose fields
- 02072e1f: return a Ref from builder.queryType

## 3.23.2

### Patch Changes

- b1cabe44: Fix types for nullable inputs in non-strict mode

## 3.23.1

### Patch Changes

- 7212a3d1: use Buffer from globalThis to avoid compilers detecting ussage of global Buffer
- fae0f943: Default schema extensions to an empty object

## 3.23.0

### Minor Changes

- cd1c0502: Add support for nested lists

## 3.22.9

### Patch Changes

- d4d41796: Update dev dependencies

## 3.22.8

### Patch Changes

- 6f00194c: Fix an issue with esm import transform

## 3.22.7

### Patch Changes

- b12f9122: Fix issue with esm build script

## 3.22.6

### Patch Changes

- d350f842: update dev deps

## 3.22.5

### Patch Changes

- 9fa27cf7: Transform dynamic type imports in d.ts files

## 3.22.4

### Patch Changes

- 3a82d645: Apply esm transform to esm d.ts definitions

## 3.22.3

### Patch Changes

- c28b8712: restore esm package.json

## 3.22.2

### Patch Changes

- 218fc68b: Fix script for copying ems d.ts definitions

## 3.22.1

### Patch Changes

- 67531f1e: Create separate typescript definitions for esm files

## 3.22.0

### Minor Changes

- 11929311: Update type definitions to work with module: "nodeNext"

## 3.21.1

### Patch Changes

- aa18acb7: update dev dependencies

## 3.21.0

### Minor Changes

- cf93c7c9: Allow nullable arguments to set null as a default value
- cf93c7c9: Fix some edge cases with how option objects become optional when no arguments are
  required

## 3.20.0

### Minor Changes

- d67764b5: Make options objecst on toSchema, queryType, and mutationType optional

## 3.19.1

### Patch Changes

- e297e78a: Support typescript@4.8

## 3.19.0

### Minor Changes

- c9b02338: Support context when using custom gloablID encoding or decoding

## 3.18.0

### Minor Changes

- 390e74a7: Add `idFieldOptions` to relay plugin options

## 3.17.0

### Minor Changes

- c5b1e2d3: Only use abstractReturnShapeKey when resolveType is not provided

## 3.16.0

### Minor Changes

- 679baa83: Add option to disable schema sorting

## 3.15.0

### Minor Changes

- 33789284: Add utils for base64 encoding that works across environments

## 3.14.0

### Minor Changes

- 13216a3d: remove all remaining circular imports

## 3.13.0

### Minor Changes

- 3a7ff291: Refactor internal imports to remove import cycles

### Patch Changes

- 3a7ff291: Update dev dependencies

## 3.12.2

### Patch Changes

- 784777c4: Fixed typo in input-field types

## 3.12.1

### Patch Changes

- 7311904e: Fix nullability option when using t.expose with a list type

## 3.12.0

### Minor Changes

- 32cb5073: Fix resolveType not being correctly applied for interfaces when isTypeOf is not used

## 3.11.1

### Patch Changes

- 4e5756ca: Update dev dependencies

## 3.11.0

### Minor Changes

- ecb2714c: Add types entry to export map in package.json and update dev dependencies

  This should fix compatibility with typescripts new `"moduleResolution": "node12"`

## 3.10.1

### Patch Changes

- 89f09498: Fix issue with argument mapping utils that caused nested lists of input objects to be
  transformed incorrectly in the relay plugin

## 3.10.0

### Minor Changes

- 205a8c73: Add support for lazyloaded interfaces and ref checks for interfaces

### Patch Changes

- 205a8c73: Recactor internal imports to reduce imports from index files

## 3.9.0

### Minor Changes

- ce1063e3: Add new tracinig packages

### Patch Changes

- 040d0664: Use direct imports rather than importing from index files where possible

## 3.8.0

### Minor Changes

- f0741c42: Set typename on field configs based on usage rather than field builder constructor.

## 3.7.1

### Patch Changes

- 6e4ccc7b: Fix loadable refs when used with builder.objectType

## 3.7.0

### Minor Changes

- 9a0ae33e: Omit resolver for exposed fields with matching names to improve perfomance in
  graphql-jit

## 3.6.0

### Minor Changes

- a8e31a70: Improve user experience when srtict mode is disabled

## 3.5.1

### Patch Changes

- 7d69b286: Fix field names that match intrinsic object properties (eg constructor)

## 3.5.0

### Minor Changes

- 6279235f: Update build process to use swc and move type definitions to dts directory

### Patch Changes

- 21a2454e: update dev dependencies

## 3.4.0

### Minor Changes

- c0bdbc1b: Fix type for InputFieldRef.kind

### Patch Changes

- cc12c8b3: Huge thank you to @kidqueb for contributing the first one-time sponsorship for pothos!

## 3.3.3

### Patch Changes

- cf4a2d14: cleanup style and comments

## 3.3.2

### Patch Changes

- 122dd782: Allow subscribe function to return a promise

## 3.3.1

### Patch Changes

- 03aecf76: update .npmignore

## 3.3.0

### Minor Changes

- 80b24ec1: Add ability to branded objects loaded by relay plugin with typename to reduce need to
  isTypeOf checks

## 3.2.0

### Minor Changes

- 4ad5f4ff: Normalize resolveType and isTypeOf behavior to match graphql spec behavior and allow
  both to be optional

### Patch Changes

- 43ca3031: Update dev dependencies

## 3.1.2

### Patch Changes

- 2d9b21cd: Use workspace:\* for dev dependencies on pothos packages

## 3.1.1

### Patch Changes

- 12ac37c7: Update readme links

## 3.1.0

### Minor Changes

- 4094e70a: Add initial support for new federation plugin

## 3.0.1

### Patch Changes

- a01abb7f: Fix compatability between prisma and auth plugins

## 3.0.0

### Major Changes

- 4caad5e4: Rename GiraphQL to Pothos

## 2.23.0

### Minor Changes

- afa16607: Fixed types for serialize in scalarType options

## 2.22.0

### Minor Changes

- 9307635a: Migrate build process to use turborepo

## 2.21.0

### Minor Changes

- 37841f1b: Revert fix for inputRef unions because of regressions

## 2.20.0

### Minor Changes

- 5b3cd026: Merge ts unions passed to inputRef and correctly use merged normalized type for
  implemented input ref

## 2.19.1

### Patch Changes

- c6aa732: graphql@15 type compatibility fix

## 2.19.0

### Minor Changes

- 6d6d54e: Add complexity plugin

## 2.18.2

### Patch Changes

- 5619aca: Standardize context caches across all plugins to correctly take advantage of
  `initContextCache`

## 2.18.1

### Patch Changes

- c85dc33: Add types entry in package.json

## 2.18.0

### Minor Changes

- aeef5e5: Update dependencies

## 2.17.0

### Minor Changes

- 9107f29: Update dependencies (includes graphql 16)

## 2.16.0

### Minor Changes

- 17db3bd: Make type refs extendable by plugins

## 2.15.3

### Patch Changes

- 045e4ec: Fix a bug in argMapper that caused mappings to be omitted if the only mappings were for
  fields for input types without nested mappings

## 2.15.2

### Patch Changes

- c976bfe: Update dependencies

## 2.15.1

### Patch Changes

- 4150f92: Fixed esm transformer for path-imports from dependencies

## 2.15.0

### Minor Changes

- dc87e68: update esm build process so extensions are added during build rather than in source

## 2.14.2

### Patch Changes

- b4b8381: Updrade deps (typescript 4.4)

## 2.14.1

### Patch Changes

- f04be64: Update dependencies

## 2.14.0

### Minor Changes

- a4c87cf: Use ".js" extensions everywhere and add module and exports to package.json to better
  support ems in node

## 2.13.2

### Patch Changes

- f13208c: bump to fix latest tag

## 2.13.1

### Patch Changes

- 9ab8fbc: re-release previous version due to build-process issue

## 2.13.0

### Minor Changes

- 3dd3ff14: Updated dev dependencies, switched to pnpm, and added changesets for releases

All notable changes to this project will be documented in this file. See
[Conventional Commits](https://conventionalcommits.org) for commit guidelines.

## 2.12.0 - 2021-08-03

#### 🚀 Updates

- add relay integration for prisma plugin
  ([e714e54](https://github.com/hayes/giraphql/commit/e714e54))

**Note:** Version bump only for package @giraphql/core

## 2.12.0-alpha.0 - 2021-08-02

#### 🚀 Updates

- add relay integration for prisma plugin
  ([0b1d378](https://github.com/hayes/giraphql/commit/0b1d378))

**Note:** Version bump only for package @giraphql/core

## 2.11.0 - 2021-07-30

#### 🚀 Updates

- add prisma plugin ([d427c82](https://github.com/hayes/giraphql/commit/d427c82))

**Note:** Version bump only for package @giraphql/core

### 2.10.2 - 2021-07-23

**Note:** Version bump only for package @giraphql/core

### 2.10.2-alpha.0 - 2021-07-17

#### 🐞 Fixes

- don't use index file import for global types in core
  ([9ee13a9](https://github.com/hayes/giraphql/commit/9ee13a9))

**Note:** Version bump only for package @giraphql/core

### 2.10.1 - 2021-07-10

#### 🐞 Fixes

- re-export from index file rather than folder to fix auto-discovery issue
  ([b1ba588](https://github.com/hayes/giraphql/commit/b1ba588))

**Note:** Version bump only for package @giraphql/core

### 2.10.0 - 2021-07-04

#### 🐞 Fixes

- format error message for better readability
  ([94f58d4](https://github.com/hayes/giraphql/commit/94f58d4))

**Note:** Version bump only for package @giraphql/core

## 2.10.0-alpha.0 - 2021-07-04

#### 🚀 Updates

- add early warning for undefined refs to simplify debugging of circular import issues
  ([095b68b](https://github.com/hayes/giraphql/commit/095b68b))

#### 📦 Dependencies

- regenerate lock file ([4d75fb4](https://github.com/hayes/giraphql/commit/4d75fb4))
- upgrade typescript ([675f6a2](https://github.com/hayes/giraphql/commit/675f6a2))

**Note:** Version bump only for package @giraphql/core

### 2.9.1 - 2021-07-02

#### 🐞 Fixes

- only create error types once ([60fddd8](https://github.com/hayes/giraphql/commit/60fddd8))

**Note:** Version bump only for package @giraphql/core

### 2.9.0 - 2021-06-28

**Note:** Version bump only for package @giraphql/core

## 2.9.0-alpha.1 - 2021-06-28

#### 🚀 Updates

- make error options optional only when options can be empty objects
  ([6791bcb](https://github.com/hayes/giraphql/commit/6791bcb))

**Note:** Version bump only for package @giraphql/core

## 2.9.0-alpha.0 - 2021-06-28

#### 🚀 Updates

- add errors plugin ([88509b4](https://github.com/hayes/giraphql/commit/88509b4))

#### 📘 Docs

- add jsdocs for plugins and fieldUtils
  ([bfe383b](https://github.com/hayes/giraphql/commit/bfe383b))

**Note:** Version bump only for package @giraphql/core

## 2.8.0 - 2021-06-11

#### 🚀 Updates

- make field options args optional when empty
  ([ae71648](https://github.com/hayes/giraphql/commit/ae71648))

#### 🐞 Fixes

- fix a couple type errors ([453bf7b](https://github.com/hayes/giraphql/commit/453bf7b))

#### 📦 Dependencies

- update dev deps ([813d9d0](https://github.com/hayes/giraphql/commit/813d9d0))

#### 📘 Docs

- add some js docs for field options ([656aa2d](https://github.com/hayes/giraphql/commit/656aa2d))

#### 🛠 Internals

- fix a couple tests ([36e6146](https://github.com/hayes/giraphql/commit/36e6146))

**Note:** Version bump only for package @giraphql/core

### 2.7.0 - 2021-06-10

#### 📘 Docs

- add example of field helpers for adding common fields to types
  ([1b0d6f8](https://github.com/hayes/giraphql/commit/1b0d6f8))

**Note:** Version bump only for package @giraphql/core

## 2.7.0-alpha.0 - 2021-06-09

#### 🚀 Updates

- plum parentShape through all ussage of output refs
  ([2dac2ca](https://github.com/hayes/giraphql/commit/2dac2ca))

**Note:** Version bump only for package @giraphql/core

## 2.6.0 - 2021-05-18

#### 🚀 Updates

- imporved support for circular imports in schema definitions
  ([72ddf0a](https://github.com/hayes/giraphql/commit/72ddf0a))

**Note:** Version bump only for package @giraphql/core

### 2.5.1 - 2021-05-12

**Note:** Version bump only for package @giraphql/core

## 2.5.0 - 2021-05-12

#### 🚀 Updates

- allow plugins to remove fields ([9370ce1](https://github.com/hayes/giraphql/commit/9370ce1))
- update deno ([7d11693](https://github.com/hayes/giraphql/commit/7d11693))

#### 🛠 Internals

- add docs and tests for removing fields
  ([a3aa90e](https://github.com/hayes/giraphql/commit/a3aa90e))

**Note:** Version bump only for package @giraphql/core

### 2.4.2 - 2021-05-10

#### 🐞 Fixes

- update ci build command ([7e1d1d2](https://github.com/hayes/giraphql/commit/7e1d1d2))

**Note:** Version bump only for package @giraphql/core

### 2.4.1 - 2021-05-10

#### 🐞 Fixes

- build esm during release script ([172d4a2](https://github.com/hayes/giraphql/commit/172d4a2))

**Note:** Version bump only for package @giraphql/core

## 2.4.0 - 2021-05-10

#### 🚀 Updates

- add esm build for all packages ([d8bbdc9](https://github.com/hayes/giraphql/commit/d8bbdc9))

#### 📘 Docs

- fix a typo ([0f2bdbb](https://github.com/hayes/giraphql/commit/0f2bdbb))
- fix links in readme ([a950d39](https://github.com/hayes/giraphql/commit/a950d39))
- fix links in readme ([6132d42](https://github.com/hayes/giraphql/commit/6132d42))
- move website link higher in readme ([2260e33](https://github.com/hayes/giraphql/commit/2260e33))

**Note:** Version bump only for package @giraphql/core

### 2.3.0 - 2021-05-09

#### 📘 Docs

- update readmes ([07c727b](https://github.com/hayes/giraphql/commit/07c727b))

**Note:** Version bump only for package @giraphql/core

## 2.3.0-alpha.0 - 2021-05-08

#### 🚀 Updates

- add new context-cache util for safer context based caching
  ([c1656cf](https://github.com/hayes/giraphql/commit/c1656cf))
- add new ParentShape helper to enable refs with different resolve and parent types
  ([18d8b1c](https://github.com/hayes/giraphql/commit/18d8b1c))
- improve resolver types with better errors and async-generator support
  ([3e39492](https://github.com/hayes/giraphql/commit/3e39492))

**Note:** Version bump only for package @giraphql/core

### 2.2.1 - 2021-05-05

#### 🐞 Fixes

- add deno files after deno-build ([3f4f94b](https://github.com/hayes/giraphql/commit/3f4f94b))

**Note:** Version bump only for package @giraphql/core

### 2.2.0 - 2021-05-05

**Note:** Version bump only for package @giraphql/core

## 2.2.0-alpha.0 - 2021-05-05

#### 🚀 Updates

- add script for generating deno compatible files
  ([6dc68c1](https://github.com/hayes/giraphql/commit/6dc68c1))

**Note:** Version bump only for package @giraphql/core

### 2.1.2 - 2021-05-02

#### 🛠 Internals

- force version bumps and update validation to 2.0 range
  ([07730b3](https://github.com/hayes/giraphql/commit/07730b3))

**Note:** Version bump only for package @giraphql/core

### 2.1.1 - 2021-05-02

#### 🛠 Internals

- migrate to @beemo/dev for dev tool configs
  ([1da1283](https://github.com/hayes/giraphql/commit/1da1283))

**Note:** Version bump only for package @giraphql/core

### 2.1.0 - 2021-04-16

**Note:** Version bump only for package @giraphql/core

## 2.1.0-alpha.0 - 2021-04-12

#### 🚀 Updates

- add giraphqlConfig to all extensions and add getInputTypeFieldConfigs method to build cache
  ([7d9c47f](https://github.com/hayes/giraphql/commit/7d9c47f))
- add new utils for mapping inputs fields in plugins
  ([be9fd1d](https://github.com/hayes/giraphql/commit/be9fd1d))
- add zod plugin ([5a77982](https://github.com/hayes/giraphql/commit/5a77982))
- build graphql types in specific order to make certain plugin use cases easier
  ([65b8942](https://github.com/hayes/giraphql/commit/65b8942))
- schemas are now sorted after being built
  ([154b51c](https://github.com/hayes/giraphql/commit/154b51c))

#### 🐞 Fixes

- args builder now coppies prototype methods from field builder so that extending FieldBuilder class
  works as expected ([bc8fd04](https://github.com/hayes/giraphql/commit/bc8fd04))
- correctly add extensions from giraphql options to build config objects for input fields
  ([33e59bc](https://github.com/hayes/giraphql/commit/33e59bc))

#### 📦 Dependencies

- update dev dependencies ([25a15d4](https://github.com/hayes/giraphql/commit/25a15d4))
- update dev deps ([cbfa0a4](https://github.com/hayes/giraphql/commit/cbfa0a4))

#### 📘 Docs

- add docs on mapping inputs ([eed4785](https://github.com/hayes/giraphql/commit/eed4785))

**Note:** Version bump only for package @giraphql/core

### 2.0.2 - 2021-03-16

**Note:** Version bump only for package @giraphql/core

### 2.0.1 - 2021-02-19

#### 🐞 Fixes

- correctly set deprecationReason ([cdc0c76](https://github.com/hayes/giraphql/commit/cdc0c76))

**Note:** Version bump only for package @giraphql/core

# 2.0.0 - 2021-02-16

#### 💥 Breaking

- update plugin API to avoid modifying args. subGraphs are now build by passing subGraph to toSchema
  ([66d456e](https://github.com/hayes/giraphql/commit/66d456e))
- update plugin exports and names to be more consistent
  ([ee07b35](https://github.com/hayes/giraphql/commit/ee07b35))

#### 🐞 Fixes

- use fieldOptionsByKind pattern for input field builder
  ([6ccf739](https://github.com/hayes/giraphql/commit/6ccf739))

#### 📦 Dependencies

- update dependencies and add license files
  ([cb0d102](https://github.com/hayes/giraphql/commit/cb0d102))

#### 📘 Docs

- add 2.0 migration guide ([48314c5](https://github.com/hayes/giraphql/commit/48314c5))
- add more docs o writing plugins ([b996fc6](https://github.com/hayes/giraphql/commit/b996fc6))
- wip - plugin guide ([cf9c6ec](https://github.com/hayes/giraphql/commit/cf9c6ec))

**Note:** Version bump only for package @giraphql/core

# 2.0.0-alpha.0 - 2021-02-10

#### 💥 Breaking

- remove field wrapper plugin api ([5d7af54](https://github.com/hayes/giraphql/commit/5d7af54))
- updated plugin API to initialize new plugins when calling toSchema
  ([05890db](https://github.com/hayes/giraphql/commit/05890db))
- you can no-longer define args on 'exposed' fields
  ([240162b](https://github.com/hayes/giraphql/commit/240162b))

#### 🚀 Updates

- add directives plugin ([b44ccde](https://github.com/hayes/giraphql/commit/b44ccde))

#### 🐞 Fixes

- add useGraphQLToolsUnorderedDirectives option to directive plugin
  ([a9e1ca6](https://github.com/hayes/giraphql/commit/a9e1ca6))

#### 📘 Docs

- add initial docs for scope auth plugin
  ([15b086d](https://github.com/hayes/giraphql/commit/15b086d))

#### 🛠 Internals

- add some basic scope-auth tests ([7ceb24a](https://github.com/hayes/giraphql/commit/7ceb24a))

**Note:** Version bump only for package @giraphql/core

### 1.6.0-alpha.1 - 2021-02-01

#### 🐞 Fixes

- add useGraphQLToolsUnorderedDirectives option to directive plugin
  ([6517dd4](https://github.com/hayes/giraphql/commit/6517dd4))

**Note:** Version bump only for package @giraphql/core

## 1.6.0-alpha.0 - 2021-02-01

#### 🚀 Updates

- add directives plugin ([ff76fe7](https://github.com/hayes/giraphql/commit/ff76fe7))

**Note:** Version bump only for package @giraphql/core

### 1.5.1 - 2021-01-26

#### 🐞 Fixes

- use thenable instead of types.isPromise to support custom promise implementations
  ([f5625e4](https://github.com/hayes/giraphql/commit/f5625e4))

**Note:** Version bump only for package @giraphql/core

### 1.5.0 - 2021-01-23

**Note:** Version bump only for package @giraphql/core

## 1.5.0-alpha.0 - 2021-01-23

#### 🚀 Updates

- improve error messages for unresolved refs and allow arguments to be implemented after references
  ([8c5a8b0](https://github.com/hayes/giraphql/commit/8c5a8b0))

**Note:** Version bump only for package @giraphql/core

### 1.4.0 - 2021-01-11

**Note:** Version bump only for package @giraphql/core

## 1.4.0-alpha.1 - 2021-01-10

#### 🚀 Updates

- only enable wrapping when a plugin with field wrapper is enabled
  ([1c24fcd](https://github.com/hayes/giraphql/commit/1c24fcd))
- remove extra async awaits in auth plugin
  ([fe9273d](https://github.com/hayes/giraphql/commit/fe9273d))
- significantly reduce number of awaits in resolve wrappers
  ([3dd028d](https://github.com/hayes/giraphql/commit/3dd028d))

**Note:** Version bump only for package @giraphql/core

# [1.1.0](https://github.com/hayes/giraphql/compare/@giraphql/core@1.1.0-alpha.0...@giraphql/core@1.1.0) (2020-10-21)

**Note:** Version bump only for package @giraphql/core

# Changelog

### 1.0.0

Initial release
