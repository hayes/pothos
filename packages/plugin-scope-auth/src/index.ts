import './global-types.js';
import './schema-builder.js';
import SchemaBuilder, {
  BasePlugin,
  type FieldKind,
  type PothosInterfaceTypeConfig,
  type PothosMutationTypeConfig,
  type PothosObjectTypeConfig,
  type PothosOutputFieldConfig,
  type PothosQueryTypeConfig,
  PothosSchemaError,
  type PothosSubscriptionTypeConfig,
  RootFieldBuilder,
  type SchemaTypes,
} from '@pothos/core';
import type { GraphQLFieldResolver, GraphQLIsTypeOfFn, GraphQLTypeResolver } from 'graphql';
import { WITH_AUTH_SCOPES_EXTENSION } from './field-builders.js';
import { isTypeOfHelper } from './is-type-of-helper.js';
import RequestCache from './request-cache.js';
import { resolveHelper } from './resolve-helper.js';
import {
  createCacheTypeGrantsStep,
  createFieldAuthScopesStep,
  createFieldGrantScopesStep,
  createResolveStep,
  createSaveTypeGrantsStep,
  createTypeAuthScopesStep,
  createTypeGrantScopesStep,
  typeAuthScopesStepKey,
} from './steps.js';
import type {
  FieldAuthScopes,
  ResolveStep,
  ScopeAuthParentLoader,
  TypeAuthScopes,
  TypeGrantScopes,
} from './types.js';
import { mayReadGrants } from './util.js';

export * from './errors.js';
export * from './types.js';
export { RequestCache };

const pluginName = 'scopeAuth';

export default pluginName;

let inResolveType = false;
export class PothosScopeAuthPlugin<Types extends SchemaTypes> extends BasePlugin<Types> {
  /**
   * Marks the versions that pass every check that reads the parent what a type's
   * `pothosScopeAuthParent` extension returns, so plugins that set it can reject older ones without
   * importing this package or parsing versions.
   */
  static readonly readsParentExtension = true;

  override wrapResolve(
    resolver: GraphQLFieldResolver<unknown, Types['Context'], object>,
    fieldConfig: PothosOutputFieldConfig<Types>,
  ): GraphQLFieldResolver<unknown, Types['Context'], object> {
    if (this.options.disableScopeAuth) {
      return resolver;
    }

    const typeConfig = this.buildCache.getTypeConfig(fieldConfig.parentType);

    if (typeConfig.graphqlKind !== 'Object' && typeConfig.graphqlKind !== 'Interface') {
      throw new PothosSchemaError(
        `Got fields for ${fieldConfig.parentType} which is a ${typeConfig.graphqlKind} which cannot have fields`,
      );
    }

    const authorizedOnSubscribe =
      !!this.builder.options.scopeAuth?.authorizeOnSubscribe && typeConfig.kind === 'Subscription';

    const declaringTypeConfig = fieldConfig.declaringType
      ? this.buildCache.getTypeConfig(fieldConfig.declaringType, 'Interface')
      : typeConfig;

    const steps = this.createResolveSteps(
      fieldConfig,
      declaringTypeConfig,
      resolver,
      this.runTypeScopesOnField(declaringTypeConfig),
      authorizedOnSubscribe,
      typeConfig.kind === 'Object' || typeConfig.kind === 'Interface' ? typeConfig : undefined,
    );

    if (steps.length > 1) {
      // Graphql runs only object types' resolvers, so the parent is a row of `typeConfig`.
      return resolveHelper(steps, this, fieldConfig, parentLoader(typeConfig));
    }

    return resolver;
  }

  runTypeScopesOnField(
    typeConfig:
      | PothosInterfaceTypeConfig
      | PothosMutationTypeConfig
      | PothosObjectTypeConfig
      | PothosQueryTypeConfig
      | PothosSubscriptionTypeConfig,
  ) {
    const nonRoot =
      (typeConfig.graphqlKind === 'Interface' || typeConfig.graphqlKind === 'Object') &&
      typeConfig.kind !== 'Query' &&
      typeConfig.kind !== 'Mutation' &&
      typeConfig.kind !== 'Subscription';

    return (
      !nonRoot ||
      !(
        typeConfig.pothosOptions.runScopesOnType ??
        this.builder.options.scopeAuth?.runScopesOnType ??
        false
      )
    );
  }

  override wrapSubscribe(
    subscriber: GraphQLFieldResolver<unknown, Types['Context'], object>,
    fieldConfig: PothosOutputFieldConfig<Types>,
  ): GraphQLFieldResolver<unknown, Types['Context'], object> {
    if (this.options.disableScopeAuth) {
      return subscriber;
    }

    const typeConfig = this.buildCache.getTypeConfig(fieldConfig.parentType);

    if (typeConfig.graphqlKind !== 'Object' && typeConfig.graphqlKind !== 'Interface') {
      throw new PothosSchemaError(
        `Got fields for ${fieldConfig.parentType} which is a ${typeConfig.graphqlKind} which cannot have fields`,
      );
    }

    if (
      !this.builder.options.scopeAuth?.authorizeOnSubscribe ||
      typeConfig.kind !== 'Subscription'
    ) {
      return subscriber;
    }

    const steps = this.createSubscribeSteps(fieldConfig, typeConfig, subscriber);

    if (steps.length > 1) {
      return resolveHelper(steps, this, fieldConfig);
    }

    return subscriber;
  }

  override wrapResolveType(
    resolveType: GraphQLTypeResolver<unknown, Types['Context']>,
  ): GraphQLTypeResolver<unknown, Types['Context']> {
    return (...args) => {
      inResolveType = true;

      try {
        return resolveType(...args);
      } finally {
        inResolveType = false;
      }
    };
  }

  override wrapIsTypeOf(
    isTypeOf: GraphQLIsTypeOfFn<unknown, Types['Context']> | undefined,
    typeConfig: PothosObjectTypeConfig,
  ): GraphQLIsTypeOfFn<unknown, Types['Context']> | undefined {
    if (this.options.disableScopeAuth) {
      return isTypeOf;
    }

    const shouldRunTypeScopes =
      typeConfig.pothosOptions.runScopesOnType ??
      this.builder.options.scopeAuth?.runScopesOnType ??
      false;

    if (!shouldRunTypeScopes) {
      return isTypeOf;
    }

    const steps = [
      ...this.createStepsForType(typeConfig, typeConfig.name, { forField: false }),
      ...this.grantSources(typeConfig).map(({ type, grantScopes }) =>
        createCacheTypeGrantsStep(grantScopes, type, typeConfig.name),
      ),
    ];

    if (steps.length === 0) {
      return isTypeOf;
    }

    const runSteps = isTypeOfHelper(steps, this, isTypeOf, parentLoader(typeConfig));

    return (source, context, info) => {
      if (inResolveType) {
        return isTypeOf?.(source, context, info) ?? false;
      }

      return runSteps(source, context, info);
    };
  }

  createStepsForType(
    typeConfig:
      | PothosInterfaceTypeConfig
      | PothosMutationTypeConfig
      | PothosObjectTypeConfig
      | PothosQueryTypeConfig
      | PothosSubscriptionTypeConfig,
    objectType: string,
    {
      skipTypeScopes,
      skipInterfaceScopes,
      forField,
    }: { skipTypeScopes?: boolean; skipInterfaceScopes?: boolean; forField: boolean },
  ) {
    const parentAuthScope = typeConfig.pothosOptions.authScopes;

    const interfaceConfigs =
      typeConfig.kind === 'Object' || typeConfig.kind === 'Interface'
        ? typeConfig.interfaces.map((iface) => this.buildCache.getTypeConfig(iface, 'Interface'))
        : [];

    const steps: ResolveStep<Types>[] = [];

    if (parentAuthScope && !skipTypeScopes) {
      steps.push(
        createTypeAuthScopesStep(
          parentAuthScope as TypeAuthScopes<Types, unknown>,
          typeConfig.name,
          objectType,
          forField,
        ),
      );
    }

    if (
      !skipInterfaceScopes &&
      !(typeConfig.kind === 'Object' && typeConfig.pothosOptions.skipInterfaceScopes)
    ) {
      for (const interfaceConfig of interfaceConfigs) {
        if (interfaceConfig.pothosOptions.authScopes) {
          steps.push(
            createTypeAuthScopesStep(
              interfaceConfig.pothosOptions.authScopes as TypeAuthScopes<Types, unknown>,
              interfaceConfig.name,
              objectType,
              forField,
            ),
          );
        }
      }
    }

    return steps;
  }

  /** The grant scopes of an object, its own and its interfaces'. Skipping scopes doesn't skip them. */
  grantSources(
    typeConfig:
      | PothosInterfaceTypeConfig
      | PothosMutationTypeConfig
      | PothosObjectTypeConfig
      | PothosQueryTypeConfig
      | PothosSubscriptionTypeConfig,
  ) {
    const configs = [
      typeConfig,
      ...(typeConfig.kind === 'Object' || typeConfig.kind === 'Interface'
        ? typeConfig.interfaces.map((iface) => this.buildCache.getTypeConfig(iface, 'Interface'))
        : []),
    ];

    return configs.flatMap(({ name, pothosOptions }) =>
      pothosOptions.grantScopes
        ? [
            {
              type: name,
              grantScopes: pothosOptions.grantScopes as TypeGrantScopes<Types, unknown>,
            },
          ]
        : [],
    );
  }

  /** Steps that save an object's type grants at its path, for a field whose checks could read them. */
  createTypeGrantSteps(
    typeConfig:
      | PothosInterfaceTypeConfig
      | PothosMutationTypeConfig
      | PothosObjectTypeConfig
      | PothosQueryTypeConfig
      | PothosSubscriptionTypeConfig,
  ): ResolveStep<Types>[] {
    const sources = this.grantSources(typeConfig);

    if (sources.length === 0) {
      return [];
    }

    // Types that run their scopes in `isTypeOf` compute their grants there.
    if (!this.runTypeScopesOnField(typeConfig)) {
      return [
        createSaveTypeGrantsStep(
          sources.map(({ type }) => type),
          typeConfig.name,
        ),
      ];
    }

    return sources.map(({ type, grantScopes }) =>
      createTypeGrantScopesStep(grantScopes, type, typeConfig.name),
    );
  }

  createResolveSteps(
    fieldConfig: PothosOutputFieldConfig<Types>,
    typeConfig:
      | PothosInterfaceTypeConfig
      | PothosMutationTypeConfig
      | PothosObjectTypeConfig
      | PothosQueryTypeConfig
      | PothosSubscriptionTypeConfig,
    resolver: GraphQLFieldResolver<unknown, Types['Context'], object>,
    shouldRunTypeScopes: boolean,
    authorizedOnSubscribe: boolean,
    ownerTypeConfig?: PothosInterfaceTypeConfig | PothosObjectTypeConfig,
  ): ResolveStep<Types>[] {
    const skipScopeOptions = {
      skipTypeScopes:
        ((fieldConfig.graphqlKind === 'Interface' || fieldConfig.graphqlKind === 'Object') &&
          fieldConfig.pothosOptions.skipTypeScopes) ??
        false,
      skipInterfaceScopes:
        ((fieldConfig.graphqlKind === 'Interface' || fieldConfig.kind === 'Object') &&
          fieldConfig.pothosOptions.skipInterfaceScopes) ??
        false,
      forField: true,
    };

    const inherited = !!ownerTypeConfig && ownerTypeConfig !== typeConfig;
    // The type whose field this is; `typeConfig` is the interface declaring it when inherited.
    const objectTypeConfig = ownerTypeConfig ?? typeConfig;
    const objectType = objectTypeConfig.name;

    const skipDeclaringInterfaceScopes =
      inherited &&
      (skipScopeOptions.skipInterfaceScopes ||
        (ownerTypeConfig.kind === 'Object' && !!ownerTypeConfig.pothosOptions.skipInterfaceScopes));

    const stepsForType: ResolveStep<Types>[] = [];

    if (!authorizedOnSubscribe) {
      if (shouldRunTypeScopes) {
        stepsForType.push(
          ...this.createStepsForType(typeConfig, objectType, {
            ...skipScopeOptions,
            skipTypeScopes: skipScopeOptions.skipTypeScopes || skipDeclaringInterfaceScopes,
            skipInterfaceScopes:
              skipScopeOptions.skipInterfaceScopes || skipDeclaringInterfaceScopes,
          }),
        );
      }

      if (inherited && this.runTypeScopesOnField(ownerTypeConfig)) {
        const seen = new Set<string | undefined>();

        if (shouldRunTypeScopes) {
          seen.add(typeAuthScopesStepKey(typeConfig.name));
        }

        for (const step of stepsForType) {
          seen.add(step.key);
        }

        for (const step of this.createStepsForType(ownerTypeConfig, objectType, skipScopeOptions)) {
          if (!step.key || !seen.has(step.key)) {
            stepsForType.push(step);
          }
        }
      }
    }

    const fieldAuthScopes = fieldConfig.pothosOptions.authScopes;
    const fieldGrantScopes = fieldConfig.pothosOptions.grantScopes;
    // `withAuth` scopes are kept separate so they run before the field's `authScopes`.
    const withAuthScopes = (
      fieldConfig.extensions as
        | { [WITH_AUTH_SCOPES_EXTENSION]?: FieldAuthScopes<Types, {}, {}>[] }
        | undefined
    )?.[WITH_AUTH_SCOPES_EXTENSION];

    const steps: ResolveStep<Types>[] = [...stepsForType];

    if (!authorizedOnSubscribe) {
      if ([...(withAuthScopes ?? []), fieldAuthScopes].some(mayReadGrants)) {
        steps.push(...this.createTypeGrantSteps(objectTypeConfig));
      }

      for (const scopes of withAuthScopes ?? []) {
        steps.push(createFieldAuthScopesStep(scopes));
      }

      if (fieldAuthScopes) {
        steps.push(createFieldAuthScopesStep(fieldAuthScopes));
      }
    }

    steps.push(createResolveStep(resolver));

    if (fieldGrantScopes) {
      steps.push(createFieldGrantScopesStep(fieldGrantScopes));
    }

    return steps;
  }

  createSubscribeSteps(
    fieldConfig: PothosOutputFieldConfig<Types>,
    typeConfig:
      | PothosInterfaceTypeConfig
      | PothosMutationTypeConfig
      | PothosObjectTypeConfig
      | PothosQueryTypeConfig
      | PothosSubscriptionTypeConfig,
    subscriber: GraphQLFieldResolver<unknown, Types['Context'], object>,
  ): ResolveStep<Types>[] {
    const stepsForType = this.createStepsForType(typeConfig, typeConfig.name, {
      skipTypeScopes:
        ((fieldConfig.graphqlKind === 'Interface' || fieldConfig.graphqlKind === 'Object') &&
          fieldConfig.pothosOptions.skipTypeScopes) ??
        false,
      skipInterfaceScopes:
        ((fieldConfig.graphqlKind === 'Interface' || fieldConfig.kind === 'Object') &&
          fieldConfig.pothosOptions.skipInterfaceScopes) ??
        false,
      forField: true,
    });

    const fieldAuthScopes = fieldConfig.pothosOptions.authScopes;
    // `withAuth` scopes are kept separate so they run before the field's `authScopes`.
    const withAuthScopes = (
      fieldConfig.extensions as
        | { [WITH_AUTH_SCOPES_EXTENSION]?: FieldAuthScopes<Types, {}, {}>[] }
        | undefined
    )?.[WITH_AUTH_SCOPES_EXTENSION];

    const steps: ResolveStep<Types>[] = [...stepsForType];

    if ([...(withAuthScopes ?? []), fieldAuthScopes].some(mayReadGrants)) {
      steps.push(...this.createTypeGrantSteps(typeConfig));
    }

    for (const scopes of withAuthScopes ?? []) {
      steps.push(createFieldAuthScopesStep(scopes));
    }

    if (fieldAuthScopes) {
      steps.push(createFieldAuthScopesStep(fieldAuthScopes));
    }

    steps.push(createResolveStep(subscriber));

    return steps;
  }
}

/**
 * Set by plugins whose rows can lack data the checks read, such as plugin-prisma and
 * plugin-drizzle, to load the parent the checks should see.
 */
function parentLoader({ extensions }: Pick<PothosObjectTypeConfig, 'extensions'>) {
  return extensions?.pothosScopeAuthParent as ScopeAuthParentLoader | undefined;
}

const fieldBuilderProto = RootFieldBuilder.prototype as PothosSchemaTypes.RootFieldBuilder<
  SchemaTypes,
  unknown,
  FieldKind
>;

fieldBuilderProto.authField = function authField(options) {
  return this.field(options as never);
};

SchemaBuilder.registerPlugin(pluginName, PothosScopeAuthPlugin, {
  v3: (options) => ({
    scopeAuthOptions: undefined,
    authScopes: undefined,
    scopeAuth: {
      ...options.scopeAuthOptions,
      authScopes: options.authScopes,
    },
  }),
});
