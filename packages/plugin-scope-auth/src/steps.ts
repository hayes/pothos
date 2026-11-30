import { isThenable, type SchemaTypes } from '@pothos/core';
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
 * The `info` that a type's scope map is evaluated with. `$granted` reads the grants of the parent of
 * `info.path`: for a field of the object, the path of the field that returned the object. `isTypeOf`
 * gets the `info` of that field, so the path goes one level below it, where the object's fields are.
 */
function grantPathInfo(info: GraphQLResolveInfo, forField: boolean): GraphQLResolveInfo {
  return forField ? info : { ...info, path: { prev: info.path, key: '', typename: undefined } };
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
          grantPathInfo(info, forField),
          () => typeScopeInfo(info, objectType, forField),
        ),
      errorMessage: `Not authorized to read fields for ${type}`,
    };
  }

  return {
    key: typeAuthScopesStepKey(type),
    run: (state, _parent, _args, _context, info) =>
      state.evaluateScopeMap(authScopes, grantPathInfo(info, forField)),
    errorMessage: `Not authorized to read fields for ${type}`,
  };
}

/** Computes a type's grants in a field of the object, and saves them at the object's path. */
export function createTypeGrantScopesStep<Types extends SchemaTypes>(
  grantScopes: TypeGrantScopes<Types, unknown>,
  type: string,
  objectType: string,
): ResolveStep<Types> {
  const cacheKey = typeScopeCacheKey(type, objectType);

  return {
    readsParent: true,
    run: (state, parent, _args, context, info, _setResolved, source) =>
      state.grantTypeScopes(cacheKey, source, info.path.prev, () =>
        grantScopes(parent, context, info),
      ),
    errorMessage: `Unknown error creating grants for ${type}`,
  };
}

/**
 * Computes a type's grants in `isTypeOf`, which only knows the path of the field returning the
 * object. The object's fields save them, with `createSaveTypeGrantsStep`.
 */
export function createCacheTypeGrantsStep<Types extends SchemaTypes>(
  grantScopes: TypeGrantScopes<Types, unknown>,
  type: string,
  objectType: string,
): ResolveStep<Types> {
  const cacheKey = typeScopeCacheKey(type, objectType);

  return {
    readsParent: true,
    run: (state, parent, _args, context, info, _setResolved, source) => {
      const scopes = state.cacheTypeGrants(cacheKey, source, () =>
        grantScopes(parent, context, typeScopeInfo(info, objectType, false)),
      );

      return isThenable(scopes) ? scopes.then(() => null) : null;
    },
    errorMessage: `Unknown error creating grants for ${type}`,
  };
}

/** Saves the grants `isTypeOf` computed for the object at its path. */
export function createSaveTypeGrantsStep<Types extends SchemaTypes>(
  types: readonly string[],
  objectType: string,
): ResolveStep<Types> {
  const cacheKeys = types.map((type) => typeScopeCacheKey(type, objectType));

  return {
    run: (state, _parent, _args, _context, info, _setResolved, source) =>
      state.saveTypeGrants(cacheKeys, source, info.path.prev),
    errorMessage: `Unknown error saving grants for ${objectType}`,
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
          return scopeMap.then((resolved) => state.evaluateScopeMap(resolved, info));
        }

        return state.evaluateScopeMap(scopeMap, info);
      },
    };
  }

  return {
    errorMessage: (_parent, _args, _context, info) =>
      `Not authorized to resolve ${info.parentType}.${info.fieldName}`,
    run: (state, _parent, _args, _context, info) => state.evaluateScopeMap(authScopes, info),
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
