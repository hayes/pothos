import SchemaBuilder from '../src';

// Like a deep merge, this follows every property a for...in loop visits, including inherited ones
function findCycles(value: unknown, path: string, parents: unknown[] = []): string[] {
  if (typeof value !== 'object' || value === null) {
    return [];
  }

  if (parents.includes(value)) {
    return [path];
  }

  const cycles: string[] = [];

  for (const key in value) {
    const child = (value as Record<string, unknown>)[key];
    cycles.push(...findCycles(child, `${path}.${key}`, [...parents, value]));
  }

  return cycles;
}

it('does not expose circular references in field extensions', () => {
  const builder = new SchemaBuilder<{}>({});
  const Node = builder.interfaceRef<{ id: string }>('Node');
  const User = builder.objectRef<{ id: string }>('User');
  const Filter = builder.inputRef<{ not?: unknown }>('Filter');

  Node.implement({
    fields: (t) => ({ id: t.exposeID('id', { exampleRequiredOptionFromPlugin: true }) }),
  });
  User.implement({
    fields: (t) => ({ friends: t.field({ type: [User], resolve: () => [] }) }),
  });
  Filter.implement({ fields: (t) => ({ not: t.field({ type: Filter }) }) });
  builder.queryType({
    fields: (t) => ({
      node: t.field({ type: Node, resolve: () => null }),
      users: t.field({ type: [User], resolve: () => [] }),
      count: t.int({ args: { filter: t.arg({ type: Filter }) }, resolve: () => 0 }),
    }),
  });

  const { node, users, count } = builder.toSchema().getQueryType()!.getFields();

  expect(findCycles(node.extensions, 'node')).toEqual([]);
  expect(findCycles(users.extensions, 'users')).toEqual([]);
  expect(findCycles(count.extensions, 'count')).toEqual([]);
});
