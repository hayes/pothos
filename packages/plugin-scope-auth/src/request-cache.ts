import {
  completeValue,
  createContextCache,
  isThenable,
  type MaybePromise,
  type Path,
  PothosValidationError,
  type SchemaTypes,
} from '@pothos/core';
import type { GraphQLResolveInfo } from 'graphql';
import {
  type AuthFailure,
  AuthScopeFailureType,
  type AuthScopeMap,
  type GrantTarget,
  type ScopeLoaderMap,
  type TypeAuthScopesFunction,
  type TypeScopeInfo,
} from './types.js';
import { cacheKey, canCache } from './util.js';

const contextCache = createContextCache(() => new WeakMap<object, RequestCache<SchemaTypes>>());

export default class RequestCache<Types extends SchemaTypes> {
  builder;

  context;

  mapCache = new Map<{}, Map<boolean, MaybePromise<AuthFailure | null>>>();

  scopeCache = new Map<keyof Types['AuthScopes'], Map<unknown, MaybePromise<AuthFailure | null>>>();

  typeCache = new Map<
    string,
    Map<unknown, (target: GrantTarget) => MaybePromise<AuthFailure | null>>
  >();

  // Grants of fields for the objects they return, by the field's response path.
  grantCache = new Map<string, Set<string>>();

  // Grants of an object's types for its fields, by the object's response path.
  typeGrantCache = new Map<string, Set<string>>();

  // The grants of each type for each object, by the value GraphQL passed, so they're computed once.
  typeGrants = new Map<string, Map<unknown, MaybePromise<readonly string[]>>>();

  scopes?: MaybePromise<ScopeLoaderMap<Types>>;

  cacheKey?: (value: unknown) => unknown;

  treatErrorsAsUnauthorized: boolean;

  defaultStrategy: 'all' | 'any';

  constructor(builder: PothosSchemaTypes.SchemaBuilder<Types>, context: Types['Context']) {
    this.builder = builder;
    this.context = context;
    this.cacheKey = builder.options.scopeAuth?.cacheKey;
    this.treatErrorsAsUnauthorized = builder.options.scopeAuth?.treatErrorsAsUnauthorized ?? false;
    this.defaultStrategy = builder.options.scopeAuth?.defaultStrategy ?? 'any';
  }

  static fromContext<T extends SchemaTypes>(
    context: T['Context'],
    builder: PothosSchemaTypes.SchemaBuilder<T>,
  ): RequestCache<T> {
    const caches = contextCache(context);

    if (!caches.has(builder)) {
      caches.set(builder, new RequestCache(builder, context) as never);
    }

    return caches.get(builder) as never;
  }

  static clearForContext<T extends SchemaTypes>(context: T['Context']): void {
    contextCache.delete(context);
  }

  getScopes(): MaybePromise<ScopeLoaderMap<Types>> {
    if (!this.scopes) {
      const scopes = this.builder.options.scopeAuth.authScopes(this.context);

      this.scopes = isThenable(scopes)
        ? scopes.then((resolved) => {
            this.scopes = resolved;

            return resolved;
          })
        : scopes;
    }

    return this.scopes;
  }

  withScopes<T>(cb: (scopes: ScopeLoaderMap<Types>) => MaybePromise<T>): MaybePromise<T> {
    const scopes = this.getScopes();

    if (isThenable(scopes)) {
      return scopes.then((resolvedScopes) => cb(resolvedScopes));
    }

    return cb(scopes);
  }

  saveGrantedScopes(scopes: readonly string[], path: Path | undefined) {
    addScopes(this.grantCache, cacheKey(path), scopes);

    return null;
  }

  /** Whether the object of the field at `path` was granted `scope`. */
  testGrantedScopes(scope: string, path: Path) {
    return this.testGrantedScopesFor(scope, { path: path.prev, typeGrants: true });
  }

  testGrantedScopesFor(scope: string, { path, typeGrants }: GrantTarget) {
    if (typeGrants && this.typeGrantCache.get(cacheKey(path))?.has(scope)) {
      return true;
    }

    // The field that returned the object: its path without the indexes of any lists.
    let fieldPath = path;

    while (typeof fieldPath?.key === 'number') {
      fieldPath = fieldPath.prev;
    }

    return this.grantCache.get(cacheKey(fieldPath))?.has(scope) ?? false;
  }

  /** Saves a type's grants for an object at its path, computing them once per object. */
  grantTypeScopes(
    key: string,
    source: unknown,
    path: Path | undefined,
    compute: () => MaybePromise<readonly string[]>,
  ) {
    return completeValue(this.cacheTypeGrants(key, source, compute), (scopes) => {
      addScopes(this.typeGrantCache, cacheKey(path), scopes);

      return null;
    });
  }

  cacheTypeGrants(
    key: string,
    source: unknown,
    compute: () => MaybePromise<readonly string[]>,
  ): MaybePromise<readonly string[]> {
    let bySource = this.typeGrants.get(key);

    if (!bySource) {
      bySource = new Map();
      this.typeGrants.set(key, bySource);
    }

    let scopes = bySource.get(source);

    if (!scopes) {
      scopes = compute();
      bySource.set(source, scopes);
    }

    return scopes;
  }

  evaluateScopeLoader<T extends keyof Types['AuthScopes']>(
    scopes: ScopeLoaderMap<Types>,
    name: T,
    arg: Types['AuthScopes'][T],
  ) {
    if (!this.scopeCache.has(name)) {
      this.scopeCache.set(name, new Map());
    }

    const cache = this.scopeCache.get(name)!;
    const key = this.cacheKey ? this.cacheKey(arg) : arg;

    if (!cache.has(key)) {
      let loader = scopes[name];

      if (typeof loader !== 'function') {
        throw new PothosValidationError(
          `Attempted to evaluate scope ${String(name)} as scope loader, but it is not a function`,
        );
      }

      loader = loader.bind(scopes);
      let result: MaybePromise<boolean>;

      if (this.treatErrorsAsUnauthorized) {
        try {
          result = (loader as (param: Types['AuthScopes'][T]) => MaybePromise<boolean>)(arg);
        } catch (error: unknown) {
          cache.set(key, {
            kind: AuthScopeFailureType.AuthScope,
            scope: name as string,
            parameter: arg,
            error: error as Error,
          });

          return cache.get(key)!;
        }
      } else {
        result = (loader as (param: Types['AuthScopes'][T]) => MaybePromise<boolean>)(arg);
      }

      if (isThenable(result)) {
        let promise: Promise<AuthFailure | null> = result.then((r) =>
          r
            ? null
            : {
                kind: AuthScopeFailureType.AuthScope,
                scope: name as string,
                parameter: arg,
                error: null,
              },
        );

        if (this.treatErrorsAsUnauthorized) {
          promise = promise.catch((error: unknown) => ({
            kind: AuthScopeFailureType.AuthScope,
            scope: name as string,
            parameter: arg,
            error: error as Error,
          }));
        }

        cache.set(key, promise);
      } else {
        cache.set(
          key,
          result
            ? null
            : {
                kind: AuthScopeFailureType.AuthScope,
                scope: name as string,
                parameter: arg,
                error: null,
              },
        );
      }
    }

    return cache.get(key)!;
  }

  evaluateScopeMapWithScopes(
    { $all, $any, $granted, ...map }: AuthScopeMap<Types>,
    scopes: ScopeLoaderMap<Types>,
    target: GrantTarget | undefined,
    forAll: boolean,
  ): MaybePromise<AuthFailure | null> {
    const scopeNames = Object.keys(map) as (keyof typeof map)[];
    const problems: AuthFailure[] = [];
    const failure: AuthFailure = {
      kind: forAll ? AuthScopeFailureType.AllAuthScopes : AuthScopeFailureType.AnyAuthScopes,
      failures: problems,
    };

    const loaderList: [
      keyof Types['AuthScopes'],
      Types['AuthScopes'][keyof Types['AuthScopes']],
    ][] = [];

    for (const scopeName of scopeNames) {
      if (scopes[scopeName] == null || scopes[scopeName] === false) {
        problems.push({
          kind: AuthScopeFailureType.AuthScope,
          scope: scopeName as string,
          parameter: map[scopeName],
          error: null,
        });
        if (forAll) {
          return failure;
        }
        continue;
      }

      const scope:
        | boolean
        | ((arg: Types['AuthScopes'][typeof scopeName]) => MaybePromise<boolean>) =
        scopes[scopeName];

      if (typeof scope === 'function') {
        loaderList.push([scopeName, map[scopeName]]);
      } else if (scope && !forAll) {
        return null;
      } else if (!scope) {
        problems.push({
          kind: AuthScopeFailureType.AuthScope,
          scope: scopeName as string,
          parameter: map[scopeName],
          error: null,
        });

        if (forAll) {
          return failure;
        }
      }
    }

    const promises: Promise<AuthFailure | null>[] = [];

    try {
      if ($granted) {
        const result = !!target && this.testGrantedScopesFor($granted, target);

        if (result && !forAll) {
          return null;
        }

        if (!result) {
          problems.push({
            kind: AuthScopeFailureType.GrantedScope,
            scope: $granted,
          });

          if (forAll) {
            return failure;
          }
        }
      }

      if ($any) {
        const anyResult = this.evaluateScopeMapFor($any, target, false);

        if (isThenable(anyResult)) {
          promises.push(anyResult);
        } else if (anyResult === null && !forAll) {
          return null;
        } else if (anyResult) {
          problems.push(anyResult);

          if (forAll) {
            return failure;
          }
        }
      }

      if ($all) {
        const allResult = this.evaluateScopeMapFor($all, target, true);

        if (isThenable(allResult)) {
          promises.push(allResult);
        } else if (allResult === null && !forAll) {
          return resolveAndReturn(null);
        } else if (allResult) {
          problems.push(allResult);

          if (forAll) {
            return resolveAndReturn(failure);
          }
        }
      }

      for (const [loaderName, arg] of loaderList) {
        const result = this.evaluateScopeLoader(scopes, loaderName, arg);

        if (isThenable(result)) {
          promises.push(result);
        } else if (result === null && !forAll) {
          return resolveAndReturn(null);
        } else if (result) {
          problems.push(result);

          if (forAll) {
            return resolveAndReturn(failure);
          }
        }
      }
    } catch (error) {
      // Earlier loaders may already be running when a later loader throws.
      Promise.all(promises).catch(() => {});
      throw error;
    }

    if (promises.length === 0) {
      return forAll && problems.length === 0 ? null : failure;
    }

    return Promise.all(promises).then((results) => {
      let hasSuccess = false;
      for (const result of results) {
        if (result) {
          problems.push(result);
        } else {
          hasSuccess = true;
        }
      }

      if (forAll) {
        return problems.length > 0 ? failure : null;
      }

      return hasSuccess ? null : failure;
    });

    function resolveAndReturn(val: AuthFailure | null) {
      if (promises.length > 0) {
        return Promise.all(promises).then(() => val);
      }

      return val;
    }
  }

  /** Evaluates `map` for the field at `info.path`. */
  evaluateScopeMap(
    map: AuthScopeMap<Types> | boolean,
    info?: GraphQLResolveInfo,
    forAll = this.defaultStrategy === 'all',
  ): MaybePromise<AuthFailure | null> {
    return this.evaluateScopeMapFor(
      map,
      info && { path: info.path.prev, typeGrants: true },
      forAll,
    );
  }

  evaluateScopeMapFor(
    map: AuthScopeMap<Types> | boolean,
    target: GrantTarget | undefined,
    forAll = this.defaultStrategy === 'all',
  ): MaybePromise<AuthFailure | null> {
    if (typeof map === 'boolean') {
      return map
        ? null
        : {
            kind: AuthScopeFailureType.AuthScopeFunction,
            error: null,
          };
    }

    let strategyCache = this.mapCache.get(map);

    if (!strategyCache?.has(forAll)) {
      const result = this.withScopes((scopes) =>
        this.evaluateScopeMapWithScopes(map, scopes, target, forAll),
      );

      if (canCache(map)) {
        if (!strategyCache) {
          strategyCache = new Map();
          this.mapCache.set(map, strategyCache);
        }

        strategyCache.set(forAll, result);
      }

      return result;
    }

    return strategyCache.get(forAll)!;
  }

  evaluateTypeScopeFunction(
    authScopes: TypeAuthScopesFunction<Types, unknown>,
    type: string,
    parent: unknown,
    target: GrantTarget,
    typeInfo: () => TypeScopeInfo,
  ) {
    const { typeCache } = this;

    if (!typeCache.has(type)) {
      typeCache.set(type, new Map());
    }

    const cache = typeCache.get(type)!;

    if (!cache.has(parent)) {
      let result: ReturnType<TypeAuthScopesFunction<Types, unknown>>;

      try {
        result = authScopes(parent, this.context, typeInfo());
      } catch (error: unknown) {
        if (!this.treatErrorsAsUnauthorized) {
          throw error;
        }

        cache.set(parent, () => ({
          kind: AuthScopeFailureType.AuthScopeFunction,
          error: error as Error,
        }));

        return cache.get(parent)!(target);
      }

      // Cache the function result, but evaluate grants against each response path.
      // evaluateScopeMap still caches maps whose outcome is independent of the path.
      cache.set(parent, (currentTarget) => {
        if (isThenable(result)) {
          const promise = result.then((resolved) =>
            this.evaluateScopeMapFor(resolved, currentTarget),
          );

          return this.treatErrorsAsUnauthorized
            ? promise.catch((error: unknown) => ({
                kind: AuthScopeFailureType.AuthScopeFunction,
                error: error as Error,
              }))
            : promise;
        }

        return this.evaluateScopeMapFor(result, currentTarget);
      });
    }

    return cache.get(parent)!(target);
  }
}

function addScopes(cache: Map<string, Set<string>>, key: string, scopes: readonly string[]) {
  const set = cache.get(key);

  if (set) {
    for (const scope of scopes) {
      set.add(scope);
    }
  } else {
    cache.set(key, new Set(scopes));
  }
}
