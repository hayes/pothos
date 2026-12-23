// Type-level assertions for the directive options (checked by `pnpm type`).
import SchemaBuilder from '@pothos/core';
import DirectivesPlugin from '@pothos/plugin-directives';
import FederationPlugin, { type ConnectDirective, type ConnectSource } from '../src';

const builder = new SchemaBuilder({
  plugins: [DirectivesPlugin, FederationPlugin],
  directives: { useGraphQLToolsUnorderedDirectives: true },
});

builder.queryField('contextArgs', (t) =>
  t.string({
    args: {
      nullable: t.arg.string({ fromContext: '$user { id }' }),
      optional: t.arg.string({ required: false, fromContext: '$user { id }' }),
      list: t.arg({
        type: ['String'],
        required: { list: false, items: false },
        fromContext: '$user { ids }',
      }),
      // @ts-expect-error list items are required by default
      defaultItems: t.arg.stringList({ fromContext: '$user { ids }' }),
      requiredItems: t.arg({
        type: ['String'],
        required: { list: false, items: true },
        // @ts-expect-error list items must be nullable
        fromContext: '$user { ids }',
      }),
      listRef: t.arg({
        type: t.arg.listRef('String', { required: false }),
        fromContext: '$user { ids }',
      }),
      defaultListRef: t.arg({
        type: t.arg.listRef('String'),
        // @ts-expect-error list items are required by default
        fromContext: '$user { ids }',
      }),
      // @ts-expect-error the context name needs a $ prefix
      prefix: t.arg.string({ fromContext: 'user { id }' }),
      // @ts-expect-error context arguments must be nullable
      required: t.arg.string({ required: true, fromContext: '$user { id }' }),
      // @ts-expect-error context arguments must be nullable
      requiredList: t.arg.stringList({ required: true, fromContext: '$user { ids }' }),
      requiredListObject: t.arg({
        type: ['String'],
        required: { list: true, items: false },
        // @ts-expect-error context arguments must be nullable
        fromContext: '$user { ids }',
      }),
    },
    resolve: (_root, { nullable, list }) => {
      const value: string | null | undefined = nullable;
      const items: (string | null | undefined)[] | null | undefined = list;
      // @ts-expect-error the value may be missing
      const required: string = nullable;
      return `${value} ${items} ${required}`;
    },
  }),
);

const requiredBuilder = new SchemaBuilder<{ DefaultInputFieldRequiredness: true }>({
  plugins: [DirectivesPlugin, FederationPlugin],
  directives: { useGraphQLToolsUnorderedDirectives: true },
  defaultInputFieldRequiredness: true,
});

requiredBuilder.queryField('contextArgs', (t) =>
  t.string({
    args: {
      optional: t.arg.string({ required: false, fromContext: '$user { id }' }),
      // @ts-expect-error arguments are required by default
      required: t.arg.string({ fromContext: '$user { id }' }),
    },
    resolve: () => '',
  }),
);

builder.inputType('Input', {
  fields: (t) => ({
    // @ts-expect-error input fields can not be set from context
    field: t.string({ fromContext: '$user { id }' }),
  }),
});

builder.enumType('Enum', {
  values: {
    A: { tag: 'a', inaccessible: true },
    // @ts-expect-error @cost is not allowed on enum values
    B: { cost: 1 },
    // @ts-expect-error @cost is not allowed on enum values
    C: { value: 1, cost: 1 },
  },
});

builder.interfaceRef<{ id: string }>('Interface').implement({
  context: ['a', 'b'],
  // @ts-expect-error @cost is not allowed on interfaces
  cost: 1,
});

builder.objectRef<{ id: string }>('Object').implement({
  external: true,
  extends: true,
  // @ts-expect-error entity is only allowed on fields
  connect: { selection: 'id', entity: true },
});

const entityConnect = { selection: 'id', entity: true };

builder.objectRef<{ id: string }>('OutsideOptions').implement({
  // @ts-expect-error entity is only allowed on fields
  connect: entityConnect,
});

builder.externalRef('External', builder.selection<{ id: string }>('id')).implement({
  // @ts-expect-error external refs always add @extends
  extends: true,
});

const externalOptions = { extends: true };

builder
  .externalRef('OutsideExternal', builder.selection<{ id: string }>('id'))
  // @ts-expect-error external refs always add @extends
  .implement(externalOptions);

export const connectors: ConnectDirective[] = [
  { selection: '$(1)' },
  { http: { GET: '/a', headers: [{ name: 'a', from: 'b' }] }, selection: 'id' },
  { http: { POST: '/a', body: '$args' }, selection: 'id', batch: { maxSize: 5 } },
  // @ts-expect-error selection is required
  { http: { GET: '/a' } },
  // @ts-expect-error a method is required
  { http: { body: '$args' }, selection: 'id' },
  // @ts-expect-error only one method is allowed
  { http: { GET: '/a', POST: '/a' }, selection: 'id' },
  // @ts-expect-error headers use either from or value
  { http: { GET: '/a', headers: [{ name: 'a', from: 'b', value: 'c' }] }, selection: 'id' },
];

export const sources: ConnectSource[] = [
  { name: 'a', http: { baseURL: 'https://a.dev', path: '$', queryParams: '$' } },
  // @ts-expect-error baseURL is required
  { name: 'a', http: {} },
];
