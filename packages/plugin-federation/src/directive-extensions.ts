import {
  type GraphQLSchema,
  isEnumType,
  isInputObjectType,
  isInterfaceType,
  isObjectType,
} from 'graphql';
import { type DirectiveOption, mergeDirectives } from './util.js';

type WithExtensions = { extensions: Readonly<Record<string, unknown>> };

function* schemaElements(schema: GraphQLSchema): Generator<WithExtensions> {
  yield schema;

  for (const type of Object.values(schema.getTypeMap())) {
    yield type;

    if (isObjectType(type) || isInterfaceType(type)) {
      for (const field of Object.values(type.getFields())) {
        yield field;
        yield* field.args;
      }
    } else if (isInputObjectType(type)) {
      yield* Object.values(type.getFields());
    } else if (isEnumType(type)) {
      yield* type.getValues();
    }
  }
}

function directivesByName(directives: DirectiveOption) {
  const byName = new Map<string, object[]>();

  for (const { name, args } of mergeDirectives(directives, [])) {
    // AST nodes print undefined arguments as null, and have to match to be recognized as duplicates
    const normalized = Object.fromEntries(
      Object.entries(args ?? {}).map(([key, value]) => [key, value ?? null]),
    );
    byName.set(name, [...(byName.get(name) ?? []), normalized]);
  }

  return Object.fromEntries(byName);
}

/**
 * `@apollo/subgraph` 2.15+ prints directives from `extensions.directives` as well as from AST
 * nodes, and only understands extensions that are keyed by directive name.
 */
export function keyDirectiveExtensionsByName(schema: GraphQLSchema) {
  for (const element of schemaElements(schema)) {
    if (element.extensions.directives) {
      element.extensions = {
        ...element.extensions,
        directives: directivesByName(element.extensions.directives as DirectiveOption),
      };
    }
  }
}
