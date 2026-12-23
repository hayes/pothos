# Federation plugin

Build [Apollo Federation 2](https://www.apollographql.com/docs/federation/) subgraphs with Pothos.
Register entity keys, resolve references from other services, and extend external types.
The examples below describe separate users, inventory, and reviews services.

## Usage

This page will describe the basics of the Pothos API for federation, but will not cover detailed
information on how federation works, or what all the terms on this page mean. For more general
information on federation, see the
[official docs](https://www.apollographql.com/docs/graphos/schema-design/federated-schemas/federation)

### Install

You will need to install the plugin, as well as the directives plugin (`@pothos/plugin-directives`)
and `@apollo/subgraph`

```package-install
npm install --save @pothos/plugin-federation @pothos/plugin-directives @apollo/subgraph
```

You will likely want to install @apollo/server as well, but it is not required if you want to use a
different server

```package-install
npm install --save @apollo/server
```

### Setup

```typescript
import SchemaBuilder from '@pothos/core';
import DirectivePlugin from '@pothos/plugin-directives';
import FederationPlugin from '@pothos/plugin-federation';
const builder = new SchemaBuilder({
  // If you are using other plugins, the federation plugin should be listed after plugins like auth that wrap resolvers
  plugins: [DirectivePlugin, FederationPlugin],
  directives: {
    // Required by @apollo/subgraph 2.15 and later
    // This will be the default in the next major version of Pothos
    useGraphQLToolsUnorderedDirectives: true,
  },
});
```

`@apollo/subgraph` 2.15 and later need directives keyed by name in `extensions.directives`. With those
versions, `toSubGraphSchema` throws an error if this option isn't set.

### Defining entities

Defining entities for your schema is a 2 step process. First you will need to define an object type
as you would normally, then you can convert that object type to an entity by providing a `key` (or
`keys`), and a method to load that entity.

```typescript
type UserRecord = { id: string; name: string; username: string };
const users: UserRecord[] = [{ id: '1', name: 'Leia', username: 'leia' }];

const User = builder.objectRef<UserRecord>('User').implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    name: t.exposeString('name'),
    username: t.exposeString('username'),
  }),
});

builder.asEntity(User, {
  key: builder.selection<{ id: string }>('id'),
  resolveReference: (user) => users.find(({ id }) => user.id === id),
});
```

The reference resolver looks up users by ID. An unknown ID produces a `null` entity in the
`_entities` response.

`keys` are defined using `builder.selection`. This method _MUST_ be called with a generic argument
that defines the types for any fields that are part of the key. `key` may also be an array.
`resolveReference` will be called with the type used by the `key` selection.

Entities are Object types that may be extended with or returned by fields in other services.
`builder.asEntity` describes how the Entity will be loaded when used by another service. The `key`
select (or selection) should use the types of scalars your server will produce for inputs. For
example, Apollo server will convert all ID fields to `string`s, even if resolvers in other services
return IDs as numbers.

### Extending external entities

External entities can be extended by calling `builder.externalRef`, and then calling implement on
the returned ref.

`builder.externalRef` takes the name of the entity, a selection (using `builder.selection`, just
like a `key` on an entity object), and a resolve method that loads an object given a `key`. The
return type of the resolver is used as the backing type for the ref, and will be the type of the
`parent` arg when defining fields for this type. The `key` also describes what fields will be
selected from another service to use as the `parent` object in resolvers for fields added when
implementing the `externalRef`.

The inventory service uses a separate builder with the setup above:

```typescript
const inventory = [{ upc: '1', inStock: true }];

const Product = builder.externalRef(
  'Product',
  builder.selection<{ upc: string }>('upc'),
  (entity) => {
    const product = inventory.find(({ upc }) => upc === entity.upc);

    // extends the entity ({upc: string}) with other product details available in this service
    return product && { ...entity, ...product };
  },
);

Product.implement({
  // Additional external fields can be defined here which can be used by `requires` or `provides` directives
  externalFields: (t) => ({
    price: t.float(),
    weight: t.float(),
  }),
  fields: (t) => ({
    // exposes properties added during loading of the entity above
    upc: t.exposeString('upc'),
    inStock: t.exposeBoolean('inStock'),
    shippingEstimate: t.float({
      // fields can add a `requires` directive for any of the externalFields defined above
      // which will be made available as part of the first arg in the resolver.
      requires: builder.selection<{ weight?: number; price?: number }>('price weight'),
      resolve: (data) => {
        // free for expensive items
        if ((data.price ?? 0) > 1000) {
          return 0;
        }
        // estimate is based on weight
        return (data.weight ?? 0) * 0.5;
      },
    }),
  }),
});
```

A gateway supplies the required `price` and `weight` fields from the originating service when
resolving `shippingEstimate`.

### Selections with inline fragments

The template-literal type that checks selection strings can not express selections that use inline
fragments (e.g. selecting through a union or interface field). For these cases, a string can be cast
to `FieldSet<Shape>` to bypass the selection string checks. The cast replaces the generic argument
of `builder.selection` — the shape is inferred from the cast, and is still used for the resolver's
`parent` type:

This independent example assumes an external `Post` reference and a `MediaUnion` whose members
are named `Image` and `Video`, both exposing a `url` field:

```typescript
import { type FieldSet } from '@pothos/plugin-federation';

type Media = { __typename: 'Image'; url: string } | { __typename: 'Video'; url: string };

Post.implement({
  externalFields: (t) => ({
    media: t.field({ type: [MediaUnion] }),
  }),
  fields: (t) => ({
    mediaUrls: t.stringList({
      requires: builder.selection(
        'media { ... on Image { url } ... on Video { url } }' as FieldSet<{ media: Media[] }>,
      ),
      resolve: (post) => post.media.map((media) => media.url),
    }),
  }),
});
```

`FieldSet` is accepted anywhere a selection string is expected, including `builder.selection` and
`ref.provides`. The selection string is not validated against the shape, so make sure the selection
matches the fields described by the generic argument.

For a reference-only entity that this service does not resolve, use this alternative key definition:

```ts
const Product = builder.externalRef(
  'Product',
  builder.keyDirective(builder.selection<{ upc: string }>('upc'), false),
);
```

### Adding a provides directive

To add a `@provides` directive, you will need to implement the Parent type of the field being
provided as an external ref, and then use the `.provides` method of the returned ref when defining
the field that will have the `@provides` directive. The provided field must be listed as an
`externalField` in the external type.

The reviews service uses another separate builder. It returns a known username with a user
reference, so the gateway does not need to fetch that field from the users service for this path:

```typescript
type ReviewRecord = { id: string; body: string; authorID: string; authorUsername: string };
const reviews: ReviewRecord[] = [
  { id: '1', body: 'Useful notebook', authorID: '1', authorUsername: 'leia' },
];

const User = builder.externalRef('User', builder.selection<{ id: string }>('id')).implement({
  externalFields: (t) => ({
    // The field that will be provided
    username: t.string(),
  }),
  fields: (t) => ({
    id: t.exposeID('id'),
  }),
});

const Review = builder.objectRef<ReviewRecord>('Review');
Review.implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    body: t.exposeString('body'),
    author: t.field({
      // using User.provides<...>(...) instead of just User adds the provide annotations
      // and ensures the resolved value includes data for the provided field
      // The generic in Type.provides works the same as the `builder.selection` method.
      type: User.provides<{ username: string }>('username'),
      resolve: (review) => ({
        id: review.authorID,
        username: review.authorUsername,
      }),
    }),
  }),
});

builder.queryType({
  fields: (t) => ({
    reviews: t.field({ type: [Review], resolve: () => reviews }),
  }),
});
```

The review's author reference includes `username`, allowing the gateway to use that provided
value without fetching it from the users service.

### Building your schema and starting a server

Each service builds and serves its own schema:

```typescript
import { ApolloServer } from '@apollo/server';
import { startStandaloneServer } from '@apollo/server/standalone';

// Use `toSubGraphSchema` method to add subGraph specific types and queries to the schema
const schema = builder.toSubGraphSchema({
  // defaults to v2.6, or a later version if your directives need it
  linkUrl: 'https://specs.apollo.dev/federation/v2.3',
  // defaults to the list of directives used in your schema
  federationDirectives: ['@key', '@external', '@requires', '@provides'],
});

const server = new ApolloServer({
  schema,
});

startStandaloneServer(server, { listen: { port: 4000 } })
  .then(({ url }) => {
    console.log(`🚀 Server ready at ${url}`);
  })
  .catch((error) => {
    throw error;
  });
```

### Printing the schema

If you are printing the schema as a string for any reason, and then using the printed schema for
Apollo Federation(submitting if using Managed Federation, or composing manually with `rover`), you
must use `printSubgraphSchema`(from `@apollo/subgraph`) or another compatible way of printing the
schema(that includes directives) in order for it to work.

You can also query `{ _service { sdl } }`. With `@apollo/subgraph` 2.15 and later, `printSubgraphSchema`
also prints the `_service` and `_entities` fields, but this query leaves them out.

With graphql 17, `@apollo/subgraph` 2.17 leaves out default values that are set in code, so an
argument like `first: Int! = 5` is printed as the required `first: Int!`. graphql 16 is not affected.

### Directive options

These options add federation directives to your types, fields, arguments, and schema. `tag`,
`federationContext`, and `cacheTag` accept a single value or an array.

| Directive             | Federation | Option                                                                                   |
| --------------------- | ---------- | ---------------------------------------------------------------------------------------- |
| `@key`                | v2.0       | `builder.asEntity`, `builder.externalRef`, and `builder.keyDirective` for `resolvable`   |
| `@extends`            | v2.0       | Added by `builder.externalRef`                                                           |
| `@external`           | v2.0       | `externalFields` on external refs                                                        |
| `@requires`           | v2.0       | `requires` on fields of external refs                                                    |
| `@provides`           | v2.0       | `ref.provides`, or `provides` on fields that return interfaces and unions                |
| `@shareable`          | v2.0       | `shareable` on objects and fields                                                        |
| `@inaccessible`       | v2.0       | `inaccessible` on types, fields, arguments, input fields, and enum values                |
| `@override`           | v2.0       | `override` on fields (`label` needs v2.7)                                                |
| `@tag`                | v2.0       | `tag` on any type, field, argument, or enum value, and the schema (schema tags need v2.3) |
| `@composeDirective`   | v2.1       | `composeDirectives` in `toSubGraphSchema`                                                |
| `@interfaceObject`    | v2.3       | `interfaceObject` in `builder.asEntity`                                                  |
| `@authenticated`      | v2.5       | `authenticated` on objects, fields, scalars, and enums                                   |
| `@requiresScopes`     | v2.5       | `requiresScopes` on objects, fields, scalars, and enums                                  |
| `@policy`             | v2.6       | `policy` on objects, fields, scalars, and enums                                          |
| `@context`            | v2.8       | `federationContext` on objects, interfaces, and unions                                   |
| `@fromContext`        | v2.8       | `fromContext` on arguments                                                               |
| `@cost`               | v2.9       | `cost` on objects, fields, arguments, input fields, scalars, and enums                   |
| `@listSize`           | v2.9       | `listSize` on fields                                                                     |
| `@connect`            | v2.10      | `directives`, see [Connectors](#connectors)                                              |
| `@source`             | v2.10      | `schemaDirectives`, see [Connectors](#connectors)                                        |
| `@cacheTag`           | v2.12      | `cacheTag` on entities and query fields                                                  |

Access control, demand control, and response caching need a router that is
[connected to GraphOS](https://www.apollographql.com/docs/graphos/routing/graphos-features).

`toSubGraphSchema` links federation v2.6, or the lowest later version that supports the directives you
use. Set `linkUrl` to link a specific version. Your router and composition need to support that version.
With `linkUrl`, directives from all of your [sub-graphs](https://pothos-graphql.dev/docs/plugins/sub-graph) are
imported. If one is newer than the linked version, list the directives to import in `federationDirectives`.

Directives you add with the `directives` option instead, like `directives: { external: {} }` on an object, are not
imported automatically. List every federation directive your schema uses in `federationDirectives`.

```ts
t.field({
  type: 'String',
  shareable: true,
  tag: ['someTag'],
  inaccessible: true,
  override: { from: 'users', label: 'percent(10)' },
  resolve: () => 'example',
});
```

`provides` selects fields from the members of an interface or union. The fields must be `externalFields`
on the member types, and the resolver needs to return them, which isn't type checked:

```ts
import { type FieldSet } from '@pothos/plugin-federation';

t.field({
  type: SearchResult,
  provides: builder.selection('... on Shop { name }' as FieldSet<{ name: string }>),
  resolve: () => ({ id: '1', name: 'Corner shop' }),
});
```

For more details on these directives, see the
[official Federation documentation](https://www.apollographql.com/docs/graphos/schema-design/federated-schemas/reference/directives).

### Access control

`FederationScopes` and `FederationPolicies` set the types of the scopes and policies you can use:

```ts
const builder = new SchemaBuilder<{
  FederationScopes: 'orders:read' | 'admin';
  FederationPolicies: 'support';
}>({
  plugins: [DirectivePlugin, FederationPlugin],
  directives: { useGraphQLToolsUnorderedDirectives: true },
});

builder.objectRef<{ total: number; notes: string }>('Order').implement({
  authenticated: true,
  fields: (t) => ({
    // Needs either scope. Scopes in the same inner array are all required
    total: t.exposeInt('total', { requiresScopes: [['orders:read'], ['admin']] }),
    notes: t.exposeString('notes', { policy: [['support']] }),
  }),
});
```

The router enforces these directives, not the subgraph. Composition no longer accepts them on
interfaces or interface fields.

### Demand control

The router uses `cost` and `listSize` to estimate how expensive a query is, and can reject queries that
cost too much. Composition rejects `cost` on interface fields.

```ts
t.field({
  type: [Product],
  args: {
    first: t.arg.int({ cost: 1 }),
  },
  cost: 5,
  listSize: { assumedSize: 10, slicingArguments: ['first'], requireOneSlicingArgument: false },
  resolve: (_root, { first }) => loadProducts(first ?? 10),
});
```

### Sharing data with contexts

A type can share its fields with the types nested below it. Name a context with
`federationContext`, then use `fromContext` on an argument to select a field from it:

```ts
const Payment = builder.objectRef<{ id: string; amount: number }>('Payment').implement({
  fields: (t) => ({
    id: t.exposeID('id', { nullable: false }),
    total: t.string({
      args: {
        currency: t.arg.string({ fromContext: '$customer { currency }' }),
      },
      resolve: (payment, { currency }) => `${payment.amount} ${currency ?? 'USD'}`,
    }),
  }),
});

builder.asEntity(Payment, {
  key: builder.selection<{ id: string }>('id'),
  resolveReference: ({ id }) => loadPayment(id),
});

builder.objectRef<{ currency: string; payments: { id: string; amount: number }[] }>('Customer').implement({
  federationContext: 'customer',
  fields: (t) => ({
    currency: t.exposeString('currency'),
    payments: t.expose('payments', { type: [Payment] }),
  }),
});
```

The router sets the argument and hides it from clients. Composition has a few requirements:

- The argument and any list items must be nullable. For lists, use `required: { list: false, items: false }`.
- The argument can't have a default value.
- The type with the argument must be an entity with a resolvable key.
- The field can't implement an interface field.
- The context must be set in the same subgraph, and its name can't contain underscores.
- Composition 2.15 rejects selections from a context that is set on a union.

### Cache tags

`cacheTag` labels cached responses, so you can invalidate them by tag:

```ts
const Product = builder.objectRef<{ id: string }>('Product').implement({
  cacheTag: ['products', 'product-{$key.id}'],
  fields: (t) => ({ id: t.exposeID('id', { nullable: false }) }),
});

builder.asEntity(Product, {
  key: builder.selection<{ id: string }>('id'),
  resolveReference: ({ id }) => ({ id }),
});

builder.queryField('product', (t) =>
  t.field({
    type: Product,
    args: { id: t.arg.string({ required: true }) },
    cacheTag: 'product-{$args.id}',
    resolve: (_root, { id }) => ({ id }),
  }),
);
```

Types with a `cacheTag` must be entities with a resolvable key. Their tags can only use `$key` fields that are part of every key.

### Connectors

[Apollo Connectors](https://www.apollographql.com/docs/graphos/connectors) let the router load data from
REST APIs. There are no options for them, but you can add `@connect` and `@source` with the
[directives plugin](https://pothos-graphql.dev/docs/plugins/directives). They need `@apollo/subgraph` 2.15 or later.

Define the directives in the `Directives` type of your builder to have them type checked:

```ts
const builder = new SchemaBuilder<{
  Directives: {
    connect: {
      locations: 'FIELD_DEFINITION' | 'OBJECT';
      args: { source?: string; http?: { GET: string }; selection: string; entity?: boolean };
    };
    link: { locations: 'SCHEMA'; args: { url: string; import?: string[] } };
    source: { locations: 'SCHEMA'; args: { name: string; http: { baseURL: string } } };
  };
}>({
  plugins: [DirectivePlugin, FederationPlugin],
  directives: { useGraphQLToolsUnorderedDirectives: true },
});

builder.queryType({
  fields: (t) => ({
    product: t.field({
      type: Product,
      nullable: true,
      args: { id: t.arg.id({ required: true }) },
      directives: {
        connect: {
          source: 'api',
          http: { GET: '/products/{$args.id}' },
          selection: 'id name',
          entity: true,
        },
      },
      // The router resolves this field, so this is never called
      resolve: () => null,
    }),
  }),
});

const schema = builder.toSubGraphSchema({
  // connect v0.4 needs federation v2.13
  linkUrl: 'https://specs.apollo.dev/federation/v2.13',
  schemaDirectives: {
    link: { url: 'https://specs.apollo.dev/connect/v0.4', import: ['@connect', '@source'] },
    source: { name: 'api', http: { baseURL: 'https://api.example.com' } },
  },
});
```

connect v0.4 also needs router v2.16 and composition v2.14.1 or later. For connect v0.1, v0.2, or v0.3, link
federation v2.10, v2.11, or v2.12.

To add a directive more than once, use an array: `source: [{ ... }, { ... }]`.

In a subgraph that uses connectors, every query and mutation field needs `@connect`.

### interface entities and @interfaceObject

Federation 2.3 introduces new features for federating interface definitions.

Pass an interface to `asEntity` to define its keys. This example assumes your service already
implements `Media` with concrete types and has a `loadMediaById` function returning those models:

```ts
const Media = builder.interfaceRef<{ id: string }>('Media').implement({
  fields: (t) => ({
    id: t.exposeID('id'),
  }),
});

builder.asEntity(Media, {
  key: builder.selection<{ id: string }>('id'),
  resolveReference: ({ id }) => loadMediaById(id),
});
```

In a separate service, extend that interface by creating an `interfaceObject`:

```ts
const Media = builder.objectRef<{ id: string }>('Media').implement({
  fields: (t) => ({
    id: t.exposeID('id'),
    // add new MediaFields here that are available on all implementors of the `Media` type
  }),
});

builder.asEntity(Media, {
  interfaceObject: true,
  key: builder.selection<{ id: string }>('id'),
  resolveReference: (ref) => ref,
});
```

See federation documentation for more details on `interfaceObject`s

### composeDirective

You can apply the `composeDirective` directive when building the subgraph schema:

```ts
import { DirectiveLocation, GraphQLDirective } from 'graphql';

export const schema = builder.toSubGraphSchema({
  // This adds the @composeDirective directive
  composeDirectives: ['@custom'],
  // composeDirective requires an @link directive on the schema pointing to the url for your directive
  schemaDirectives: {
    link: { url: 'https://myspecs.dev/myCustomDirective/v1.0', import: ['@custom'] },
  },
  // You currently also need to provide an actual implementation for your Directive
  directives: [
    new GraphQLDirective({
      locations: [DirectiveLocation.OBJECT, DirectiveLocation.INTERFACE],
      name: 'custom',
    }),
  ],
});
```
