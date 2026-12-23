import './global-types.js';
import * as GraphQL from 'graphql';
import {
  type ArgumentNode,
  astFromValue,
  type ConstDirectiveNode,
  type ConstValueNode,
  type DirectiveNode,
  type EnumValueDefinitionNode,
  type FieldDefinitionNode,
  type GraphQLArgument,
  GraphQLEnumType,
  type GraphQLEnumValue,
  type GraphQLField,
  type GraphQLFieldMap,
  type GraphQLInputField,
  type GraphQLInputFieldMap,
  GraphQLInputObjectType,
  GraphQLInterfaceType,
  GraphQLList,
  GraphQLNonNull,
  GraphQLObjectType,
  GraphQLScalarType,
  GraphQLSchema,
  type GraphQLType,
  GraphQLUnionType,
  type InputValueDefinitionNode,
  Kind,
  type ListTypeNode,
  lexicographicSortSchema,
  type NamedTypeNode,
  type OperationTypeNode,
  parseValue,
  type TypeNode,
  type ValueNode,
  valueFromAST,
  valueFromASTUntyped,
} from 'graphql';
import type { DirectiveList } from './types.js';

type DirectiveDefinitions = Map<string, readonly GraphQLArgument[]>;

export default function mockAst(schema: GraphQLSchema, sortSchema: boolean) {
  const types = schema.getTypeMap();
  const definitions = directiveDefinitions(schema, sortSchema);

  schema.extensionASTNodes = [
    {
      kind: Kind.SCHEMA_EXTENSION,
      directives: directiveNodes(schema.extensions?.directives as DirectiveList, null, definitions),
      operationTypes: (
        [
          {
            operation: 'query' as OperationTypeNode,
            node: schema.getQueryType(),
          },
          {
            operation: 'mutation' as OperationTypeNode,
            node: schema.getMutationType(),
          },
          {
            operation: 'subscription' as OperationTypeNode,
            node: schema.getSubscriptionType(),
          },
        ] as const
      )
        .filter(
          ({ node, operation }) =>
            node && node.name !== `${operation[0].toUpperCase()}${operation.slice(1)}`,
        )
        .map(({ operation, node }) => ({
          kind: Kind.OPERATION_TYPE_DEFINITION,
          operation,
          type: { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: node!.name } },
        })),
    },
  ];

  for (const typeName of Object.keys(types)) {
    const type = types[typeName];

    if (type instanceof GraphQLObjectType) {
      type.astNode ||= {
        kind: Kind.OBJECT_TYPE_DEFINITION,
        name: { kind: Kind.NAME, value: typeName },
        description: type.description ? { kind: Kind.STRING, value: type.description } : undefined,
        interfaces: type.getInterfaces().map((iface) => typeNode(iface) as NamedTypeNode),
        fields: fieldNodes(type.getFields(), definitions),
        directives: directiveNodes(type.extensions?.directives as DirectiveList, null, definitions),
      };
    } else if (type instanceof GraphQLInterfaceType) {
      type.astNode ||= {
        kind: Kind.INTERFACE_TYPE_DEFINITION,
        name: { kind: Kind.NAME, value: typeName },
        description: type.description ? { kind: Kind.STRING, value: type.description } : undefined,
        interfaces: type.getInterfaces().map((iface) => typeNode(iface) as NamedTypeNode),
        fields: fieldNodes(type.getFields(), definitions),
        directives: directiveNodes(type.extensions?.directives as DirectiveList, null, definitions),
      };
    } else if (type instanceof GraphQLUnionType) {
      type.astNode ||= {
        kind: Kind.UNION_TYPE_DEFINITION,
        name: { kind: Kind.NAME, value: typeName },
        description: type.description ? { kind: Kind.STRING, value: type.description } : undefined,
        types: type.getTypes().map((iface) => typeNode(iface) as NamedTypeNode),
        directives: directiveNodes(type.extensions?.directives as DirectiveList, null, definitions),
      };
    } else if (type instanceof GraphQLEnumType) {
      type.astNode ||= {
        kind: Kind.ENUM_TYPE_DEFINITION,
        name: { kind: Kind.NAME, value: typeName },
        description: type.description ? { kind: Kind.STRING, value: type.description } : undefined,
        values: enumValueNodes(type.getValues(), definitions),
        directives: directiveNodes(type.extensions?.directives as DirectiveList, null, definitions),
      };
    } else if (type instanceof GraphQLScalarType) {
      type.astNode ||= {
        kind: Kind.SCALAR_TYPE_DEFINITION,
        name: { kind: Kind.NAME, value: typeName },
        description: type.description ? { kind: Kind.STRING, value: type.description } : undefined,
        directives: directiveNodes(type.extensions?.directives as DirectiveList, null, definitions),
      };
    } else if (type instanceof GraphQLInputObjectType) {
      type.astNode ||= {
        kind: Kind.INPUT_OBJECT_TYPE_DEFINITION,
        name: { kind: Kind.NAME, value: typeName },
        description: type.description ? { kind: Kind.STRING, value: type.description } : undefined,
        fields: inputFieldNodes(type.getFields(), definitions),
        directives: directiveNodes(type.extensions?.directives as DirectiveList, null, definitions),
      };
    }
  }
}

// The args of each directive, in the order they will have once the schema is sorted
function directiveDefinitions(schema: GraphQLSchema, sortSchema: boolean): DirectiveDefinitions {
  const directives = schema.getDirectives();
  const sorted = sortSchema ? lexicographicSortSchema(new GraphQLSchema({ directives })) : schema;

  return new Map(
    directives.map(({ name }) => {
      // Looked up by name, because nothing prevents two definitions with the same name
      const { args } = schema.getDirective(name)!;

      return [
        name,
        sorted
          .getDirective(name)!
          .args.map((arg) => args.find((other) => other.name === arg.name)!),
      ];
    }),
  );
}

function typeNode(type: GraphQLType): TypeNode {
  if (type instanceof GraphQLList) {
    return { kind: Kind.LIST_TYPE, type: typeNode(type.ofType) };
  }

  if (type instanceof GraphQLNonNull) {
    return {
      kind: Kind.NON_NULL_TYPE,
      type: typeNode(type.ofType as GraphQLType) as ListTypeNode | NamedTypeNode,
    };
  }

  return { kind: Kind.NAMED_TYPE, name: { kind: Kind.NAME, value: type.name } };
}

function valueNode(value: unknown, arg?: GraphQLArgument): ValueNode {
  if (value == null) {
    return { kind: Kind.NULL };
  }

  if (arg) {
    return astFromValue(value, arg.type) as ValueNode;
  }

  if (Array.isArray(value)) {
    return { kind: Kind.LIST, values: value.map((val) => valueNode(val)) };
  }

  switch (typeof value) {
    case 'object':
      return {
        kind: Kind.OBJECT,
        fields: Object.entries(value!)
          .filter(([, fieldValue]) => fieldValue !== undefined)
          .map(([key, fieldValue]) => ({
            kind: Kind.OBJECT_FIELD,
            name: { kind: Kind.NAME, value: key },
            value: valueNode(fieldValue),
          })),
      };
    default:
      return parseValue(JSON.stringify(value));
  }
}

// The default for an arg, if graphql-tools would read the same value back from an untyped AST node.
// Enums with internal values and numeric IDs don't, and objects like dates only look like they do
function readableDefault(arg: GraphQLArgument): unknown {
  try {
    const literal = (arg as { default?: unknown }).default ? inputDefaultNode(arg) : undefined;
    const value = literal ? valueFromAST(literal, arg.type) : arg.defaultValue;

    if (value === undefined || (value && typeof value === 'object' && !Array.isArray(value))) {
      return undefined;
    }

    const untyped = valueFromASTUntyped(valueNode(value, arg));

    return JSON.stringify(untyped) === JSON.stringify(value) ? value : undefined;
  } catch {
    // Some custom scalar values can't be printed or serialized
    return undefined;
  }
}

// graphql-tools reads directives from both extensions and AST nodes. It only recognizes duplicates when
// the args have the same order, and it only fills in defaults for some of its comparisons, so both
// copies need complete args
function completeArgs(args: object | undefined, definition: readonly GraphQLArgument[]): object {
  const provided = new Map(Object.entries(args ?? {}).filter(([, value]) => value !== undefined));
  const ordered = definition
    .map((arg) => [
      arg.name,
      provided.has(arg.name) ? provided.get(arg.name) : readableDefault(arg),
    ])
    .filter(([, value]) => value !== undefined);

  return Object.fromEntries([...ordered, ...provided]);
}

function completeDirectives(directives: Record<string, object>, definitions: DirectiveDefinitions) {
  for (const [name, args] of Object.entries(directives)) {
    const definition = definitions.get(name);

    if (definition) {
      directives[name] = Array.isArray(args)
        ? args.map((entry) => completeArgs(entry, definition))
        : completeArgs(args, definition);
    }
  }
}

function directiveNodes(
  rawDirectives: DirectiveList | Record<string, object> | undefined,
  deprecationReason: string | null,
  definitions: DirectiveDefinitions,
): readonly ConstDirectiveNode[] {
  if (!rawDirectives && !deprecationReason) {
    return [];
  }

  const directives = rawDirectives ?? [];

  // Also updates the extensions these came from
  if (!Array.isArray(directives)) {
    completeDirectives(directives, definitions);
  }

  const directiveList = Array.isArray(directives)
    ? [...directives]
    : Object.keys(directives).flatMap((name) =>
        Array.isArray(directives[name])
          ? (directives[name] as object[]).map((args) => ({
              name,
              args,
            }))
          : {
              name,
              args: directives[name],
            },
      );

  if (deprecationReason) {
    const deprecatedIndex = directiveList.findIndex((directive) => directive.name === 'deprecated');
    const deprecatedDirective = {
      name: 'deprecated',
      args: {
        reason: deprecationReason!,
      },
    };

    if (deprecatedIndex === -1) {
      directiveList.unshift(deprecatedDirective);
    } else {
      directiveList[deprecatedIndex] = deprecatedDirective;
    }
  }

  return directiveList.map((directive): DirectiveNode => {
    const definition = definitions.get(directive.name);
    return {
      kind: Kind.DIRECTIVE,
      name: { kind: Kind.NAME, value: directive.name },
      arguments:
        directive.args &&
        Object.keys(directive.args)
          .filter((argName) => (directive.args as Record<string, unknown>)[argName] !== undefined)
          .map(
            (argName): ArgumentNode => ({
              kind: Kind.ARGUMENT,
              name: { kind: Kind.NAME, value: argName },
              value: valueNode(
                (directive.args as Record<string, unknown>)[argName],
                definition?.find((arg) => arg.name === argName),
              ),
            }),
          ),
    };
  }) as readonly ConstDirectiveNode[];
}

function fieldNodes(
  fields: GraphQLFieldMap<unknown, unknown>,
  definitions: DirectiveDefinitions,
): FieldDefinitionNode[] {
  return Object.keys(fields).map((fieldName) => {
    const field: GraphQLField<unknown, unknown> = fields[fieldName];

    field.astNode ||= {
      kind: Kind.FIELD_DEFINITION,
      description: field.description ? { kind: Kind.STRING, value: field.description } : undefined,
      name: { kind: Kind.NAME, value: fieldName },
      arguments: argumentNodes(field.args, definitions),
      type: typeNode(field.type),
      directives: directiveNodes(
        field.extensions?.directives as DirectiveList,
        field.deprecationReason ?? null,
        definitions,
      ),
    };

    return field.astNode!;
  });
}

// GraphQL 17 defaults contain external values or literals; legacy defaultValue
// contains an already-coerced internal value and must use astFromValue instead.
function inputDefaultNode(field: GraphQLArgument | GraphQLInputField): ConstValueNode | undefined {
  const defaultInput = (field as { default?: { value?: unknown; literal?: ConstValueNode } })
    .default;
  if (defaultInput) {
    const { valueToLiteral } = GraphQL as typeof GraphQL & {
      valueToLiteral: (value: unknown, type: GraphQLArgument['type']) => ConstValueNode | undefined;
    };
    return defaultInput.literal ?? valueToLiteral(defaultInput.value, field.type);
  }

  return field.defaultValue === undefined
    ? undefined
    : (astFromValue(field.defaultValue, field.type) as ConstValueNode | undefined);
}

function inputFieldNodes(
  fields: GraphQLInputFieldMap,
  definitions: DirectiveDefinitions,
): InputValueDefinitionNode[] {
  return Object.keys(fields).map((fieldName) => {
    const field: GraphQLInputField = fields[fieldName];

    field.astNode ||= {
      kind: Kind.INPUT_VALUE_DEFINITION,
      description: field.description ? { kind: Kind.STRING, value: field.description } : undefined,
      name: { kind: Kind.NAME, value: fieldName },
      type: typeNode(field.type),
      defaultValue: inputDefaultNode(field),
      directives: directiveNodes(
        field.extensions?.directives as DirectiveList,
        field.deprecationReason ?? null,
        definitions,
      ),
    };

    return field.astNode!;
  });
}

function argumentNodes(
  args: readonly GraphQLArgument[],
  definitions: DirectiveDefinitions,
): InputValueDefinitionNode[] {
  return args.map((arg): InputValueDefinitionNode => {
    arg.astNode ||= {
      kind: Kind.INPUT_VALUE_DEFINITION,
      description: arg.description ? { kind: Kind.STRING, value: arg.description } : undefined,
      name: { kind: Kind.NAME, value: arg.name },
      type: typeNode(arg.type),
      defaultValue: inputDefaultNode(arg),
      directives: directiveNodes(
        arg.extensions?.directives as DirectiveList,
        arg.deprecationReason ?? null,
        definitions,
      ),
    };

    return arg.astNode;
  });
}

function enumValueNodes(
  values: readonly GraphQLEnumValue[],
  definitions: DirectiveDefinitions,
): readonly EnumValueDefinitionNode[] {
  return values.map((value): EnumValueDefinitionNode => {
    value.astNode ||= {
      kind: Kind.ENUM_VALUE_DEFINITION,
      description: value.description ? { kind: Kind.STRING, value: value.description } : undefined,
      name: { kind: Kind.NAME, value: value.name },
      directives: directiveNodes(
        value.extensions?.directives as DirectiveList,
        value.deprecationReason ?? null,
        definitions,
      ),
    };

    return value.astNode;
  });
}
