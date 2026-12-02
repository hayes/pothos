import {
  createContextCache,
  isThenable,
  type MaybePromise,
  type Path,
  PothosValidationError,
  type SchemaTypes,
} from '@pothos/core';
import {
  type AuthFailure,
  AuthScopeFailureType,
  type AuthScopeMap,
  type ScopeLoaderMap,
  type TypeAuthScopesFunction,
  type TypeScopeInfo,
} from './types.js';
import { cacheKey, readsGrants } from './util.js';

/** Whether a scope was granted to the object a check is for. */
export type GrantLookup = (scope: string) => boolean;

const contextCache = createContextCache(() => new WeakMap<object, RequestCache<SchemaTypes>>());

export default class RequestCache<Types extends SchemaTypes> {
  builder;

  context;

  mapCache = new Map<{}, Map<boolean, MaybePromise<AuthFailure | null>>>();

  scopeCache = new Map<keyof Types['AuthScopes'], Map<unknown, MaybePromise<AuthFailure | null>>>();

  typeCache = new Map<
    string,
    Map<unknown, (granted: GrantLookup) => MaybePromise<AuthFailure | null>>
  >();

  // Grants of fields for the objects they return, by the field's response path.
  fieldGrantsByPath = new Map<string, Set<string>>();

  // Grants of each type for each object, by root field and type, then by the value GraphQL passed for
  // the object. Parent loaders reload objects for each root field, and a mutation field can change
  // them for the next.
  typeGrantsBySource = new Map<string, Map<unknown, MaybePromise<readonly string[]>>>();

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

  saveFieldGrants(scopes: readonly string[], path: Path | undefined) {
    const granted = getOrCreate(this.fieldGrantsByPath, cacheKey(path), () => new Set<string>());

    for (const scope of scopes) {
      granted.add(scope);
    }
  }

  /** The grants of the field that returned the object at `path`. */
  fieldGrants(path: Path | undefined): GrantLookup {
    return (scope) => this.hasFieldGrant(path, scope);
  }

  /**
   * The grants of the object at `path`: those of the field that returned it, and those of its types
   * (`typeKeys`) for its value, `source`.
   */
  objectGrants(path: Path | undefined, typeKeys: readonly string[], source: unknown): GrantLookup {
    // Built on first use: most checks never read `$granted`.
    let keys: string[] | undefined;

    return (scope) => {
      keys ??= typeKeys.map((key) => typeGrantsKey(key, path));

      return (
        keys.some((key) => this.hasTypeGrant(key, source, scope)) || this.hasFieldGrant(path, scope)
      );
    };
  }

  /** A type's grants for the object at `path`, computed with `compute` once per object. */
  computeTypeGrants(
    key: string,
    path: Path | undefined,
    source: unknown,
    compute: () => MaybePromise<readonly string[]>,
  ): MaybePromise<readonly string[]> {
    const bySource = getOrCreate(
      this.typeGrantsBySource,
      typeGrantsKey(key, path),
      () => new Map(),
    );
    let scopes = bySource.get(source);

    if (!scopes) {
      const computed = compute();

      scopes = isThenable(computed)
        ? computed.then((resolved) => {
            bySource.set(source, resolved);

            return resolved;
          })
        : computed;
      bySource.set(source, scopes);
    }

    return scopes;
  }

  // Grants are computed before the checks that read them, so a pending or missing entry grants nothing.
  private hasTypeGrant(key: string, source: unknown, scope: string) {
    const scopes = this.typeGrantsBySource.get(key)?.get(source);

    return !isThenable(scopes) && !!scopes?.includes(scope);
  }

  private hasFieldGrant(path: Path | undefined, scope: string) {
    // The field that returned the object: its path without the indexes of any lists.
    let fieldPath = path;

    while (typeof fieldPath?.key === 'number') {
      fieldPath = fieldPath.prev;
    }

    return !!this.fieldGrantsByPath.get(cacheKey(fieldPath))?.has(scope);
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
    granted: GrantLookup | undefined,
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
        const result = !!granted?.($granted);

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
        const anyResult = this.evaluateScopeMap($any, granted, false);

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
        const allResult = this.evaluateScopeMap($all, granted, true);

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

  /** Evaluates `map`, with `granted` for `$granted`, which fails without it. */
  evaluateScopeMap(
    map: AuthScopeMap<Types> | boolean,
    granted?: GrantLookup,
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
        this.evaluateScopeMapWithScopes(map, scopes, granted, forAll),
      );

      // The result of a map using `$granted` depends on the object.
      if (!readsGrants(map)) {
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
    granted: GrantLookup,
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

        return cache.get(parent)!(granted);
      }

      // Cache the function result, but evaluate `$granted` for each object.
      // evaluateScopeMap still caches maps that don't use it.
      cache.set(parent, (currentGranted) => {
        if (isThenable(result)) {
          const promise = result.then((resolved) =>
            this.evaluateScopeMap(resolved, currentGranted),
          );

          return this.treatErrorsAsUnauthorized
            ? promise.catch((error: unknown) => ({
                kind: AuthScopeFailureType.AuthScopeFunction,
                error: error as Error,
              }))
            : promise;
        }

        return this.evaluateScopeMap(result, currentGranted);
      });
    }

    return cache.get(parent)!(granted);
  }
}

function getOrCreate<K, V>(map: Map<K, V>, key: K, create: () => V) {
  let value = map.get(key);

  if (value === undefined) {
    value = create();
    map.set(key, value);
  }

  return value;
}

/** A type's key, under the root field of `path`, or `*` when the object is the operation's root. */
function typeGrantsKey(key: string, path: Path | undefined) {
  let root = path;

  while (root?.prev) {
    root = root.prev;
  }

  return `${root ? root.key : '*'}:${key}`;
}
