import './global-types.js';
import './schema-builder.js';
import SchemaBuilder, {
  BasePlugin,
  type PothosEnumValueConfig,
  type PothosInputFieldConfig,
  type PothosOutputFieldConfig,
  PothosSchemaError,
  type PothosTypeConfig,
  type SchemaTypes,
  type TypeParam,
  unwrapOutputListParam,
} from '@pothos/core';
import { defaultFieldResolver } from 'graphql';
import { providesMap } from './external-ref.js';
import {
  addUsedDirectives,
  type DirectiveList,
  type DirectiveOption,
  entityMapping,
  keyDirective,
  mergeDirectives,
} from './util.js';

export { hasResolvableKey } from './schema-builder.js';

export * from './types.js';

const pluginName = 'federation';

export default pluginName;

export class PothosFederationPlugin<Types extends SchemaTypes> extends BasePlugin<Types> {
  override onTypeConfig(typeConfig: PothosTypeConfig): PothosTypeConfig {
    const entityConfig = entityMapping.get(this.builder)?.get(typeConfig.name);

    const apollo = entityConfig
      ? {
          ...(typeConfig.extensions?.apollo as {}),
          subgraph: {
            ...(typeConfig.extensions?.apollo as { subgraph: {} })?.subgraph,
            resolveReference: entityConfig.resolveReference,
          },
        }
      : typeConfig.extensions?.apollo;

    const typeDirectives = [
      ...(entityConfig ? keyDirective(entityConfig.key) : []),
      ...(entityConfig?.interfaceObject ? [{ name: 'interfaceObject', args: {} }] : []),
      ...getCommonDirectives(typeConfig),
    ];

    addUsedDirectives(this.builder, typeDirectives);

    return {
      ...typeConfig,
      extensions: {
        ...typeConfig.extensions,
        apollo,
        directives: mergeDirectives(
          this.builder,
          typeConfig.extensions?.directives as DirectiveOption,
          typeDirectives,
        ),
      },
    };
  }

  override onOutputFieldConfig(
    fieldConfig: PothosOutputFieldConfig<Types>,
  ): PothosOutputFieldConfig<Types> | null {
    const options = fieldConfig.pothosOptions as PothosSchemaTypes.FieldOptionsByKind<
      Types,
      unknown,
      TypeParam<Types>,
      false,
      {},
      {},
      {}
    >['ExtendedEntity'];

    const provides =
      options.provides?.selection ?? providesMap.get(unwrapOutputListParam(options.type));
    const resolve = (
      fieldConfig.kind === 'ExternalEntity' ? (defaultFieldResolver as never) : fieldConfig.resolve
    )!;

    const fieldDirectives = [
      options.requires ? { name: 'requires', args: { fields: options.requires.selection } } : null,
      fieldConfig.kind === 'ExternalEntity' ? { name: 'external' } : null,
      provides ? { name: 'provides', args: { fields: provides } } : null,
      fieldConfig.pothosOptions.override
        ? { name: 'override', args: fieldConfig.pothosOptions.override }
        : null,
      ...getCommonDirectives(fieldConfig),
    ].filter(Boolean) as DirectiveList;

    addUsedDirectives(this.builder, fieldDirectives);

    const directives = mergeDirectives(
      this.builder,
      fieldConfig.extensions?.directives as DirectiveOption,
      fieldDirectives,
    );

    return {
      ...fieldConfig,
      resolve,
      extensions: {
        ...fieldConfig.extensions,
        directives,
      },
    };
  }

  override onInputFieldConfig(fieldConfig: PothosInputFieldConfig<Types>) {
    if (
      (fieldConfig.pothosOptions as { fromContext?: string }).fromContext &&
      fieldConfig.defaultValue !== undefined
    ) {
      throw new PothosSchemaError(
        `Argument ${fieldConfig.name} of ${fieldConfig.parentType}.${fieldConfig.parentField} can not have a default value because it uses fromContext`,
      );
    }

    return addCommonDirectives(this.builder, fieldConfig);
  }

  override onEnumValueConfig(valueConfig: PothosEnumValueConfig<Types>) {
    return addCommonDirectives(this.builder, valueConfig);
  }
}

function getCommonDirectives<
  T extends {
    extensions?: Record<string, unknown> | null;
    pothosOptions: {
      tag?: string[] | string;
      inaccessible?: boolean;
      shareable?: boolean;
      authenticated?: boolean;
      requiresScopes?: unknown[][];
      policy?: unknown[][];
      cost?: number;
      listSize?: {
        assumedSize?: number;
        slicingArguments?: string[];
        sizedFields?: string[];
        requireOneSlicingArgument?: boolean;
      };
      external?: boolean;
      extends?: boolean;
      context?: string[] | string;
      fromContext?: string;
      cacheTag?: string[] | string;
      connect?: object | object[];
    };
  },
>(config: T) {
  const {
    tag = [],
    external,
    extends: isExtension,
    context = [],
    fromContext,
    cacheTag = [],
    connect = [],
  } = config.pothosOptions;
  const requiresScopes = config.pothosOptions.requiresScopes
    ? {
        name: 'requiresScopes',
        args: { scopes: config.pothosOptions.requiresScopes },
      }
    : null;
  const policy = config.pothosOptions.policy
    ? { name: 'policy', args: { policies: config.pothosOptions.policy } }
    : null;
  const cost =
    config.pothosOptions.cost !== undefined
      ? { name: 'cost', args: { weight: config.pothosOptions.cost } }
      : null;
  const listSize = config.pothosOptions.listSize
    ? {
        name: 'listSize',
        args: Object.fromEntries(
          Object.entries(config.pothosOptions.listSize).filter(([, v]) => v !== undefined),
        ),
      }
    : null;

  return [
    config.pothosOptions.inaccessible ? { name: 'inaccessible' } : null,
    config.pothosOptions.shareable ? { name: 'shareable' } : null,
    config.pothosOptions.authenticated ? { name: 'authenticated' } : null,
    requiresScopes,
    policy,
    cost,
    listSize,
    ...[tag].flat().map((name) => ({ name: 'tag', args: { name } })),
    external ? { name: 'external' } : null,
    isExtension ? { name: 'extends' } : null,
    ...[context].flat().map((name) => ({ name: 'context', args: { name } })),
    fromContext ? { name: 'fromContext', args: { field: fromContext } } : null,
    ...[cacheTag].flat().map((format) => ({ name: 'cacheTag', args: { format } })),
    ...[connect].flat().map((args) => ({ name: 'connect', args })),
  ].filter(Boolean) as DirectiveList;
}

function addCommonDirectives<
  Types extends SchemaTypes,
  T extends {
    extensions?: Record<string, unknown> | null;
    pothosOptions: {
      tag?: string[] | string;
      inaccessible?: boolean;
    };
  },
>(builder: PothosSchemaTypes.SchemaBuilder<Types>, config: T): T {
  const commonDirectives = getCommonDirectives(config);
  addUsedDirectives(builder, commonDirectives);

  const directives = mergeDirectives(
    builder,
    config.extensions?.directives as DirectiveOption,
    commonDirectives,
  );

  return {
    ...config,
    extensions: {
      ...config.extensions,
      directives,
    },
  };
}

SchemaBuilder.registerPlugin(pluginName, PothosFederationPlugin);
