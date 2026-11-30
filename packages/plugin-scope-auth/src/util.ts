import type { Path, PothosFieldConfig, SchemaTypes } from '@pothos/core';

import type { AuthScopeMap, FieldAuthScopes } from './index.js';

export function canCache<Types extends SchemaTypes>(map: AuthScopeMap<Types>): boolean {
  if (map.$granted) {
    return false;
  }

  return (map.$all ? canCache(map.$all) : true) && (map.$any ? canCache(map.$any) : true);
}

/** Whether field scopes could use `$granted`. A function's scope map isn't known until it runs. */
export function mayReadGrants<Types extends SchemaTypes>(
  scopes: FieldAuthScopes<Types, {}, {}> | undefined,
): boolean {
  return typeof scopes === 'function' || (!!scopes && !canCache(scopes));
}

export function cacheKey(path: Path | undefined) {
  if (!path) {
    // Root
    return '*';
  }

  let key = String(path.key);
  let current = path.prev;

  while (current) {
    key = `${current.key}.${key}`;
    current = current.prev;
  }

  return key;
}

export function isObjectOrInterface(fieldConfig: PothosFieldConfig<never>) {
  return (
    (fieldConfig.graphqlKind === 'Interface' || fieldConfig.graphqlKind === 'Object') &&
    fieldConfig.kind !== 'Query' &&
    fieldConfig.kind !== 'Mutation' &&
    fieldConfig.kind !== 'Subscription'
  );
}
