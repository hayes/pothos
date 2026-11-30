import { completeValue, isThenable, type SchemaTypes } from '@pothos/core';
import type { GraphQLFieldResolver, GraphQLResolveInfo } from 'graphql';
import type {
  FieldAuthScopes,
  FieldGrantScopes,
  ResolveStep,
  TypeAuthScopes,
  TypeGrantScopes,
  TypeScopeInfo,
} from './types.js';

export function typeAuthScopesStepKey(type: string) {
  return `authScopes:${type}`;
}

/**
 * The `info` passed to type scope functions. A field check's `info` already has the object being
 * checked as its `parentType`; `isTypeOf` gets the `info` of the field returning the object.
 */
function typeScopeInfo(
  info: GraphQLResolveInfo,
  objectType: string,
  forField: boolean,
): TypeScopeInfo {
  return forField
    ? info
    : {
        schema: info.schema,
        parentType: info.schema.getType(objectType) as TypeScopeInfo['parentType'],
      };
}

/**
 * The response path of the object a type check is for. A field check's `info.path` is a field of
 * the object; `isTypeOf` gets the `info` of the field returning it.
 */
function objectPath(info: GraphQLResolveInfo, forField: boolean) {
  return forField ? info.path.prev : info.path;
}

// Scopes from an interface run once for each implementing object type, and their functions see
// that type, so their results are cached separately for each one.
function typeScopeCacheKey(type: string, objectType: string) {
  return type === objectType ? type : `${type}/${objectType}`;
}

export function createTypeAuthScopesStep<Types extends SchemaTypes>(
  authScopes: TypeAuthScopes<Types, unknown>,
  type: string,
  objectType: string,
  forField: boolean,
): ResolveStep<Types> {
  if (typeof authScopes === 'function') {
    const cacheKey = typeScopeCacheKey(type, objectType);

    return {
      key: typeAuthScopesStepKey(type),
      readsParent: true,
      run: (state, parent, _args, _context, info) =>
        state.evaluateTypeScopeFunction(
          authScopes,
          cacheKey,
          parent,
          state.fieldGrants(objectPath(info, forField)),
          () => typeScopeInfo(info, objectType, forField),
        ),
      errorMessage: `Not authorized to read fields for ${type}`,
    };
  }

  return {
    key: typeAuthScopesStepKey(type),
    run: (state, _parent, _args, _context, info) =>
      state.evaluateScopeMap(authScopes, state.fieldGrants(objectPath(info, forField))),
    errorMessage: `Not authorized to read fields for ${type}`,
  };
}

/**
 * Computes the object's grants from `type` in `isTypeOf`, which only knows the path of the field
 * returning the object. Its fields save them, with `createTypeGrantScopesStep`.
 */
export function createComputeTypeGrantsStep<Types extends SchemaTypes>(
  grantScopes: TypeGrantScopes<Types, unknown>,
  type: string,
  objectType: string,
): ResolveStep<Types> {
  const key = typeScopeCacheKey(type, objectType);

  return {
    readsParent: true,
    run: (state, parent, _args, context, info, _setResolved, source) =>
      completeValue(
        state.typeGrantsFor(key, source, () =>
          grantScopes(parent, context, typeScopeInfo(info, objectType, false)),
        ),
        () => null,
      ),
    errorMessage: `Unknown error creating grants for ${type}`,
  };
}

/**
 * Saves the object's grants from `type` at its path, for its fields' checks. With `grantScopes` the
 * step computes them if needed; without, it saves what `isTypeOf` computed for the same value.
 */
export function createTypeGrantScopesStep<Types extends SchemaTypes>(
  type: string,
  objectType: string,
  grantScopes?: TypeGrantScopes<Types, unknown>,
): ResolveStep<Types> {
  const key = typeScopeCacheKey(type, objectType);

  return {
    readsParent: !!grantScopes,
    run: (state, parent, _args, context, info, _setResolved, source) =>
      completeValue(
        state.typeGrantsFor(
          key,
          source,
          grantScopes && (() => grantScopes(parent, context, info)),
        ) ?? [],
        (scopes) => state.saveTypeGrants(scopes, info.path.prev),
      ),
    errorMessage: `Unknown error creating grants for ${type}`,
  };
}

export function createFieldAuthScopesStep<Types extends SchemaTypes>(
  authScopes: FieldAuthScopes<Types, {}, {}>,
): ResolveStep<Types> {
  if (typeof authScopes === 'function') {
    return {
      readsParent: true,
      errorMessage: (_parent, _args, _context, info) =>
        `Not authorized to resolve ${info.parentType}.${info.fieldName}`,
      run: (state, parent, args, context, info) => {
        const scopeMap = authScopes(parent as {}, args, context, info);

        if (isThenable(scopeMap)) {
          return scopeMap.then((resolved) =>
            state.evaluateScopeMap(resolved, state.objectGrants(info.path.prev)),
          );
        }

        return state.evaluateScopeMap(scopeMap, state.objectGrants(info.path.prev));
      },
    };
  }

  return {
    errorMessage: (_parent, _args, _context, info) =>
      `Not authorized to resolve ${info.parentType}.${info.fieldName}`,
    run: (state, _parent, _args, _context, info) =>
      state.evaluateScopeMap(authScopes, state.objectGrants(info.path.prev)),
  };
}

export function createFieldGrantScopesStep<Types extends SchemaTypes>(
  grantScopes: FieldGrantScopes<Types, {}, {}>,
): ResolveStep<Types> {
  return {
    readsParent: typeof grantScopes === 'function',
    errorMessage: (_parent, _args, _context, info) =>
      `Unknown issue generating grants for ${info.parentType}.${info.fieldName}`,
    run: (state, parent, args, context, info) => {
      if (typeof grantScopes !== 'function') {
        state.saveGrantedScopes(grantScopes, info.path);

        return null;
      }
      const result = grantScopes(parent as {}, args, context, info);

      if (isThenable(result)) {
        return result.then((resolved) => {
          state.saveGrantedScopes(resolved, info.path);

          return null;
        });
      }

      state.saveGrantedScopes(result, info.path);

      return null;
    },
  };
}

export function createResolveStep<Types extends SchemaTypes>(
  resolver: GraphQLFieldResolver<unknown, Types['Context'], object>,
): ResolveStep<Types> {
  return {
    errorMessage: (_parent, _args, _context, info) =>
      `Unknown issue resolving ${info.parentType}.${info.fieldName}`,
    run: (_state, parent, args, context, info, setResolved) => {
      const result: unknown = resolver(parent, args, context, info);

      if (isThenable(result)) {
        return Promise.resolve(result).then((resolved) => {
          setResolved(resolved);

          return null;
        });
      }

      setResolved(result);

      return null;
    },
  };
}
