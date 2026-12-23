import SchemaBuilder from '@pothos/core';
import DirectivesPlugin from '@pothos/plugin-directives';
import { graphql, parse, subscribe } from 'graphql';
import FederationPlugin from '../src';

it('keeps enum values, scalars, defaults and subscriptions when adding federation fields', async () => {
  const builder = new SchemaBuilder<{ Scalars: { Upper: { Input: string; Output: string } } }>({
    plugins: [DirectivesPlugin, FederationPlugin],
    directives: { useGraphQLToolsUnorderedDirectives: true },
  });
  builder.scalarType('Upper', {
    serialize: (value) => String(value).toUpperCase(),
    parseValue: (value) => `parsed-${value}`,
  });
  const Size = builder.enumType('Size', { values: { SMALL: { value: 1 }, LARGE: { value: 2 } } });
  builder.queryType({
    fields: (t) => ({
      size: t.field({
        type: Size,
        args: { size: t.arg({ type: Size, defaultValue: 2 }) },
        resolve: (_, args) => {
          expect(args.size).toBe(2);
          return args.size;
        },
      }),
      upper: t.field({
        type: 'Upper',
        args: { value: t.arg({ type: 'Upper', required: true }) },
        resolve: (_, args) => args.value,
      }),
    }),
  });
  builder.subscriptionType({
    fields: (t) => ({
      count: t.int({
        subscribe: async function* () {
          yield await Promise.resolve(1);
        },
        resolve: (value) => (value as number) + 1,
      }),
    }),
  });
  const schema = builder.toSubGraphSchema({});

  expect(
    await graphql({
      schema,
      source: 'query ($value: Upper!) { size upper(value: $value) }',
      variableValues: { value: 'a' },
    }),
  ).toEqual({ data: { size: 'LARGE', upper: 'PARSED-A' } });

  const events = await subscribe({ schema, document: parse('subscription { count }') });
  const { value } = await (events as AsyncGenerator<unknown>).next();
  expect(value).toEqual({ data: { count: 2 } });
});

it('keeps schema extensions', () => {
  const builder = new SchemaBuilder({
    plugins: [DirectivesPlugin, FederationPlugin],
    directives: { useGraphQLToolsUnorderedDirectives: true },
  });
  builder.queryType({ fields: (t) => ({ hello: t.string({ resolve: () => '' }) }) });

  const { extensions } = builder.toSubGraphSchema({ extensions: { example: { enabled: true } } });

  expect(extensions).toMatchObject({
    example: { enabled: true },
    directives: { link: [{ url: 'https://specs.apollo.dev/federation/v2.6' }] },
  });
});

it.each(['_Service', '_Entity', '_Any'])('rejects a user type named %s', (name) => {
  const builder = new SchemaBuilder({
    plugins: [DirectivesPlugin, FederationPlugin],
    directives: { useGraphQLToolsUnorderedDirectives: true },
  });
  const Entity = builder.objectRef<{ id: string }>('User').implement({
    fields: (t) => ({ id: t.exposeID('id') }),
  });
  builder.asEntity(Entity, {
    key: builder.selection<{ id: string }>('id'),
    resolveReference: (user) => user,
  });
  const Type = builder.objectRef<{ id: string }>(name).implement({
    fields: (t) => ({ id: t.exposeID('id') }),
  });
  builder.queryType({
    fields: (t) => ({ value: t.field({ type: Type, resolve: () => ({ id: '1' }) }) }),
  });

  expect(() => builder.toSubGraphSchema({})).toThrow(name);
});
