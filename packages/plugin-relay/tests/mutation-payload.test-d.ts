import SchemaBuilder, { type ObjectRef } from '@pothos/core';
import { expectTypeOf, it } from 'vitest';
import RelayPlugin from '../src';

class InvalidName extends Error {}

const builder = new SchemaBuilder<{}>({
  plugins: [RelayPlugin],
});

type Types = typeof builder.$inferSchemaTypes;

builder.queryType({ fields: (t) => ({ ping: t.boolean({ resolve: () => true }) }) });
builder.mutationType();

it('excludes returned errors from the payload parent', () => {
  const { payloadType } = builder.relayMutationField(
    'rename',
    { inputFields: (t) => ({ name: t.string({ required: true }) }) },
    {
      resolve: async (_parent, { input }) =>
        input.name ? { displayName: input.name } : new InvalidName('A name is required'),
    },
    {
      outputFields: (t) => ({
        displayName: t.string({
          resolve: (parent) => {
            expectTypeOf(parent).toEqualTypeOf<{ displayName: string }>();

            return parent.displayName;
          },
        }),
      }),
    },
  );

  expectTypeOf(payloadType).toEqualTypeOf<ObjectRef<Types, { displayName: string }>>();
});

it('keeps a success shape that looks like an error', () => {
  builder.relayMutationField(
    'notify',
    null,
    { resolve: () => ({ name: 'notice', message: 'saved' }) },
    {
      outputFields: (t) => ({
        message: t.string({
          resolve: (parent) => {
            expectTypeOf(parent).toEqualTypeOf<{ name: string; message: string }>();

            return parent.message;
          },
        }),
      }),
    },
  );
});
