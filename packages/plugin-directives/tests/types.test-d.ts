import SchemaBuilder from '@pothos/core';
import type { GraphQLSchema } from 'graphql';
import { expectTypeOf } from 'vitest';
import DirectivesPlugin, { type Directives, type DirectivesOption } from '../src';

describe('directive types', () => {
  it('accepts directives with multiple locations in the ordered (array) format', () => {
    const builder = new SchemaBuilder<{
      Directives: {
        multi: { locations: 'FIELD_DEFINITION' | 'OBJECT'; args: { name: string } };
      };
    }>({
      plugins: [DirectivesPlugin],
    });

    builder.queryType({
      directives: [{ name: 'multi', args: { name: 'root' } }],
      fields: (t) => ({
        hello: t.string({
          directives: [{ name: 'multi', args: { name: 'field' } }],
          resolve: () => '',
        }),
      }),
    });

    expectTypeOf(builder.toSchema()).toEqualTypeOf<GraphQLSchema>();
  });

  it('accepts repeated directives in the object format', () => {
    const builder = new SchemaBuilder<{
      Directives: {
        multi: { locations: 'FIELD_DEFINITION'; args: { name: string } };
        schema: { locations: 'SCHEMA'; args: { name: string } };
      };
    }>({
      plugins: [DirectivesPlugin],
    });

    builder.queryType({
      fields: (t) => ({
        once: t.string({ directives: { multi: { name: 'a' } }, resolve: () => '' }),
        repeated: t.string({
          directives: { multi: [{ name: 'a' }, { name: 'b' }] },
          resolve: () => '',
        }),
        invalid: t.string({
          // @ts-expect-error name must be a string
          directives: { multi: [{ name: 'a' }, { name: 1 }] },
          resolve: () => '',
        }),
        location: t.string({
          // @ts-expect-error only allowed on the schema
          directives: { schema: [{ name: 'a' }] },
          resolve: () => '',
        }),
      }),
    });

    builder.toSchema({ schemaDirectives: { schema: [{ name: 'a' }, { name: 'b' }] } });
  });

  it('keeps single args in the exported Directives type', () => {
    type Types = PothosSchemaTypes.ExtendDefaultTypes<{
      Directives: { once: { locations: 'OBJECT'; args: { name: string } } };
    }>;

    expectTypeOf<
      NonNullable<Exclude<Directives<Types, 'OBJECT'>, unknown[]>['once']>['name']
    >().toEqualTypeOf<string>();
    expectTypeOf<Directives<Types, 'OBJECT'>>().toExtend<DirectivesOption<Types, 'OBJECT'>>();
  });
});
