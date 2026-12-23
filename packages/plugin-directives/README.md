# Directives plugin

Attach schema directives to Pothos types and fields. The plugin records directive metadata in
GraphQL extensions and AST nodes. A schema transformer or another consumer implements the
behavior of directives such as rate limits or authorization checks.

## Install

```package-install
npm install --save @pothos/plugin-directives
```

## Declare and attach directives

The `Directives` schema type declares each directive's allowed locations and argument shape.
This example records a `rateLimit` directive on the `hello` field:

```typescript
import SchemaBuilder from '@pothos/core';
import DirectivesPlugin from '@pothos/plugin-directives';

const builder = new SchemaBuilder<{
  Directives: {
    rateLimit: {
      locations: 'FIELD_DEFINITION';
      args: { limit: number; duration: number };
    };
  };
}>({
  plugins: [DirectivesPlugin],
  directives: {
    // Needed by most tools that use @graphql-tools/utils 10.4 or later
    // This will be the default in the next major version of Pothos
    useGraphQLToolsUnorderedDirectives: true,
  },
});

builder.queryType({
  fields: (t) => ({
    hello: t.string({
      directives: [{ name: 'rateLimit', args: { limit: 5, duration: 60 } }],
      resolve: () => 'world',
    }),
  }),
});
```

The schema still returns `world` on every request until a consumer applies the rate limit.
The generic checks your Pothos definitions; it does not register a GraphQL directive definition.

## Directive formats

Pass an array of directives. A directive can appear more than once:

```typescript
builder.queryField('greeting', (t) =>
  t.string({
    directives: [{ name: 'rateLimit', args: { limit: 5, duration: 60 } }],
    resolve: () => 'hello',
  }),
);
```

An object keyed by directive name is also accepted. This is an alternative definition of the same
field:

```typescript
builder.queryField('greeting', (t) =>
  t.string({
    directives: { rateLimit: { limit: 5, duration: 60 } },
    resolve: () => 'hello',
  }),
);
```

To repeat a directive in this format, use an array of arguments: `{ rateLimit: [{ ... }, { ... }] }`.

With `useGraphQLToolsUnorderedDirectives: true`, `extensions.directives` is an object keyed by
directive name. `@graphql-tools/utils` 10.4 and later expect this format, and so does
`@apollo/subgraph` 2.15 and later. With a list, they print extra directives named `@0`, `@1` and so on.
Repeated directives are grouped by name, so `@b @a @b` becomes `@b @b @a`.

Without the option, `extensions.directives` is an array of `{ name, args }` entries in their original
order. The object format will be the default in the next major version of Pothos.

## Locations

Use `directives` in the options for the type, field, argument, or enum value being annotated.
The supported locations are:

- `ARGUMENT_DEFINITION`
- `ENUM_VALUE`
- `ENUM`
- `FIELD_DEFINITION`
- `INPUT_FIELD_DEFINITION`
- `INPUT_OBJECT`
- `INTERFACE`
- `OBJECT`
- `SCALAR`
- `SCHEMA`
- `UNION`

For `SCHEMA` directives, use `schemaDirectives` on `builder.toSchema()`. Declare `SCHEMA` among
that directive's allowed locations in the `Directives` generic. The separate `directives` option
on `toSchema()` accepts GraphQL directive definitions; it does not attach directives to the schema.

## Apply directive behavior

Pass the built schema to the transformer supplied by your directive library. For example, with
`graphql-rate-limit-directive` installed:

```typescript
import { rateLimitDirective } from 'graphql-rate-limit-directive';

const { rateLimitDirectiveTransformer } = rateLimitDirective();
const schema = rateLimitDirectiveTransformer(builder.toSchema());
```

Check the consumer's required extensions format and directive-definition setup when integrating
another library. Pothos stores the annotations; the consumer determines their runtime behavior.
