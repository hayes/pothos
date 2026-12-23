import SchemaBuilder from '@pothos/core';
import DirectivesPlugin from '@pothos/plugin-directives';
import FederationPlugin from '@pothos/plugin-federation';
import PrismaPlugin from '@pothos/plugin-prisma';
import RelayPlugin from '@pothos/plugin-relay';
import type PrismaTypes from '../../prisma/generated.ts';
import { getDatamodel } from '../../prisma/generated.ts';
import { db } from '../db.ts';

export const builder = new SchemaBuilder<{
  PrismaTypes: PrismaTypes;
  Scalars: {
    ID: { Input: string; Output: number | string };
  };
}>({
  plugins: [DirectivesPlugin, PrismaPlugin, FederationPlugin, RelayPlugin],
  directives: { useGraphQLToolsUnorderedDirectives: true },
  prisma: {
    client: db,
    dmmf: getDatamodel(),
  },
  relay: {
    clientMutationId: 'omit',
    cursorType: 'String',
    pageInfoTypeOptions: {
      shareable: true,
    },
  },
});

const User = builder.prismaObject('User', {
  fields: (t) => ({
    id: t.exposeID('id'),
    firstName: t.exposeString('firstName'),
    lastName: t.exposeString('lastName'),
    fullName: t.string({
      resolve: (user) => `${user.firstName} ${user.lastName}`,
    }),
  }),
});

builder.asEntity(User, {
  key: builder.selection<{ id: string }>('id'),
  resolveReference: ({ id }) => db.user.findFirst({ where: { id: Number.parseInt(id, 10) } }),
});

builder.queryType({
  fields: (t) => ({
    user: t.prismaField({
      type: 'User',
      nullable: true,
      args: {
        id: t.arg.id({ required: true }),
      },
      resolve: (query, _root, args) =>
        db.user.findUnique({
          ...query,
          where: { id: Number.parseInt(args.id, 10) },
        }),
    }),
    users: t.prismaConnection({
      type: 'User',
      nullable: true,
      cursor: 'id',
      resolve: (query, _root, _args) =>
        db.user.findMany({
          ...query,
        }),
    }),
  }),
});

export const schema = builder.toSubGraphSchema({});
