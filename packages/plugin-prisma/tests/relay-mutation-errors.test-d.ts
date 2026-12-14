import SchemaBuilder from '@pothos/core';
import ErrorsPlugin from '@pothos/plugin-errors';
import RelayPlugin from '@pothos/plugin-relay';
import { expectTypeOf } from 'vitest';
import PrismaPlugin, { type PrismaTypesFromClient } from '../src';
import type { prisma } from './example/builder';
import { getDatamodel } from './generated.js';

class InvalidName extends Error {}

type PrismaTypes = PrismaTypesFromClient<typeof prisma>;

const builder = new SchemaBuilder<{ PrismaTypes: PrismaTypes }>({
  plugins: [ErrorsPlugin, PrismaPlugin, RelayPlugin],
  errors: { directResult: true },
  prisma: {
    client: () => null as never,
    dmmf: getDatamodel(),
  },
});

builder.queryType({ fields: (t) => ({ ping: t.boolean({ resolve: () => true }) }) });
builder.mutationType();

builder.relayMutationField(
  'rename',
  {
    inputFields: (t) => ({ name: t.string({ required: true }) }),
  },
  {
    errors: { types: [InvalidName] },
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
