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
import { mayReadGrants } from './util.js';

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
export function typeScopeCacheKey(type: string, objectType: string) {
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
 * Computes the object's grants from `type`, for the checks of its fields. It runs in `isTypeOf` for
 * objects whose scopes run there, and otherwise in the fields that could read the grants.
 */
export function createTypeGrantScopesStep<Types extends SchemaTypes>(
  grantScopes: TypeGrantScopes<Types, unknown>,
  type: string,
  objectType: string,
  forField: boolean,
): ResolveStep<Types> {
  const key = typeScopeCacheKey(type, objectType);

  return {
    readsParent: true,
    run: (state, parent, _args, context, info, _setResolved, source) =>
      completeValue(
        state.computeTypeGrants(key, objectPath(info, forField), source, () =>
          grantScopes(parent, context, typeScopeInfo(info, objectType, forField)),
        ),
        () => null,
      ),
    errorMessage: `Unknown error creating grants for ${type}`,
  };
}

/** `typeGrantKeys` are the cache keys of the grants of the object's types. */
export function createFieldAuthScopesStep<Types extends SchemaTypes>(
  authScopes: FieldAuthScopes<Types, {}, {}>,
  typeGrantKeys: readonly string[],
): ResolveStep<Types> {
  if (typeof authScopes === 'function') {
    return {
      readsParent: true,
      errorMessage: (_parent, _args, _context, info) =>
        `Not authorized to resolve ${info.parentType}.${info.fieldName}`,
      run: (state, parent, args, context, info, _setResolved, source) => {
        const scopeMap = authScopes(parent as {}, args, context, info);
        const granted = state.objectGrants(objectPath(info, true), typeGrantKeys, source);

        if (isThenable(scopeMap)) {
          return scopeMap.then((resolved) => state.evaluateScopeMap(resolved, granted));
        }

        return state.evaluateScopeMap(scopeMap, granted);
      },
    };
  }

  if (!mayReadGrants(authScopes)) {
    return {
      errorMessage: (_parent, _args, _context, info) =>
        `Not authorized to resolve ${info.parentType}.${info.fieldName}`,
      run: (state) => state.evaluateScopeMap(authScopes),
    };
  }

  return {
    errorMessage: (_parent, _args, _context, info) =>
      `Not authorized to resolve ${info.parentType}.${info.fieldName}`,
    run: (state, _parent, _args, _context, info, _setResolved, source) =>
      state.evaluateScopeMap(
        authScopes,
        state.objectGrants(objectPath(info, true), typeGrantKeys, source),
      ),
  };
}

export function createFieldGrantScopesStep<Types extends SchemaTypes>(
  grantScopes: FieldGrantScopes<Types, {}, {}>,
): ResolveStep<Types> {
  return {
    readsParent: typeof grantScopes === 'function',
    errorMessage: (_parent, _args, _context, info) =>
      `Unknown issue generating grants for ${info.parentType}.${info.fieldName}`,
    run: (state, parent, args, context, info) =>
      completeValue(
        typeof grantScopes === 'function'
          ? grantScopes(parent as {}, args, context, info)
          : grantScopes,
        (scopes) => {
          state.saveFieldGrants(scopes, info.path);

          return null;
        },
      ),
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
