# @pothos/tracing-sentry

## 1.2.0

### Minor Changes

- 52d2f15: `ignoreError` can now be a function that receives the error and returns `true` to skip it, like `ignoreError: (error) => error instanceof NotFoundError`

## 1.1.5

### Patch Changes

- 76e06e7: Rebuild with TypeScript 7. Source files now use explicit `.js` import extensions (enforced by
  lint) instead of adding them during the build, and declaration files are emitted by TypeScript
  7's compiler. Published output is functionally unchanged.

## 1.1.4

### Patch Changes

- 3403c66: update dependencies

## 1.1.3

### Patch Changes

- 1622740: update dependencies

## 1.1.2

### Patch Changes

- cd7f309: Update dependencies

## 1.1.1

### Patch Changes

- 951988d: Remove @sentry/tracing from @pothos/sentry-tracing

## 1.1.0

### Minor Changes

- 27af377: replace eslint and prettier with biome

## 1.0.3

### Patch Changes

- 2a4f293: Fix ignoreError option in sentry tracing plugin

## 1.0.2

### Patch Changes

- Updated dependencies [777f6de]
  - @pothos/core@4.0.2
  - @pothos/plugin-tracing@1.0.2

## 1.0.1

### Patch Changes

- 9bd203e: Fix graphql peer dependency version to match documented minumum version
- Updated dependencies [9bd203e]
  - @pothos/core@4.0.1
  - @pothos/plugin-tracing@1.0.1

## 1.0.0

### Minor Changes

- 29841a8: Release Pothos v4 🎉 see https://pothos-graphql.dev/docs/migrations/v4 for more details

### Patch Changes

- c1e6dcb: update readmes
- Updated dependencies [c1e6dcb]
- Updated dependencies [29841a8]
  - @pothos/plugin-tracing@1.0.0
  - @pothos/core@4.0.0

## 1.0.0-next.1

### Patch Changes

- update readmes
- Updated dependencies
  - @pothos/plugin-tracing@1.0.0-next.1
  - @pothos/core@4.0.0-next.1

## 1.0.0-next.0

### Minor Changes

- 29841a8: Release Pothos v4 🎉 see https://pothos-graphql.dev/docs/migrations/v4 for more details

### Patch Changes

- Updated dependencies [29841a8]
  - @pothos/core@4.0.0-next.0
  - @pothos/plugin-tracing@1.0.0-next.0

## 0.8.1

### Patch Changes

- 1ecea46: revert accidental pinning of graphql peer dependency

## 0.8.0

### Minor Changes

- cea5c66: Update sentry plugin to be compatible with sentry v8

## 0.7.9

### Patch Changes

- 4c6bc638: Add provinance to npm releases

## 0.7.8

### Patch Changes

- d4d41796: Update dev dependencies

## 0.7.7

### Patch Changes

- 6f00194c: Fix an issue with esm import transform

## 0.7.6

### Patch Changes

- b12f9122: Fix issue with esm build script

## 0.7.5

### Patch Changes

- d350f842: update dev deps

## 0.7.4

### Patch Changes

- 9fa27cf7: Transform dynamic type imports in d.ts files

## 0.7.3

### Patch Changes

- 3a82d645: Apply esm transform to esm d.ts definitions

## 0.7.2

### Patch Changes

- 218fc68b: Fix script for copying ems d.ts definitions

## 0.7.1

### Patch Changes

- 67531f1e: Create separate typescript definitions for esm files

## 0.7.0

### Minor Changes

- 11929311: Update type definitions to work with module: "nodeNext"

## 0.6.1

### Patch Changes

- aa18acb7: update dev dependencies

## 0.6.0

### Minor Changes

- d67764b5: Make options objecst on toSchema, queryType, and mutationType optional

## 0.5.2

### Patch Changes

- e297e78a: Support typescript@4.8

## 0.5.1

### Patch Changes

- 3ead60ae: update dev deps

## 0.5.0

### Minor Changes

- 3a7ff291: Refactor internal imports to remove import cycles

### Patch Changes

- 3a7ff291: Update dev dependencies

## 0.4.4

### Patch Changes

- 7311904e: Update dev deps

## 0.4.3

### Patch Changes

- c8f75aa1: Update dev dependencies

## 0.4.2

### Patch Changes

- 4e5756ca: Update dev dependencies

## 0.4.1

### Patch Changes

- 4b24982f: Update dev dependencies

## 0.4.0

### Minor Changes

- ecb2714c: Add types entry to export map in package.json and update dev dependencies

  This should fix compatibility with typescripts new `"moduleResolution": "node12"`

## 0.3.0

### Minor Changes

- b6b7e487: Add onSpan/onSegment to more trace providers

## 0.2.0

### Minor Changes

- b8c10140: Add span descrions

## 0.1.0

### Minor Changes

- ce1063e3: Add new tracinig packages
