import type {
  EnumValues,
  FieldNullability,
  FieldRequiredness,
  InputFieldMap,
  InputType,
  InterfaceParam,
  ObjectParam,
  RootName,
  SchemaTypes,
  TypeParam,
} from '@pothos/core';
import type { PothosDirectivesPlugin } from './index.js';
import type { DirectiveLocation, DirectivesOption } from './types.js';

declare global {
  export namespace PothosSchemaTypes {
    export interface Plugins<Types extends SchemaTypes> {
      directives: PothosDirectivesPlugin<Types>;
    }

    export interface UserSchemaTypes {
      Directives: Record<
        string,
        {
          locations: DirectiveLocation;
          args?: Record<string, unknown>;
        }
      >;
    }

    export interface ExtendDefaultTypes<PartialTypes extends Partial<UserSchemaTypes>> {
      Directives: PartialTypes['Directives'] & {};
    }

    export interface SchemaBuilderOptions<Types extends SchemaTypes> {
      directives?: {
        /**
         * Store directives in `extensions.directives` as an object keyed by directive name.
         * Needed by most tools that use `@graphql-tools/utils` 10.4 or later, and by `@apollo/subgraph` 2.15 or later
         */
        useGraphQLToolsUnorderedDirectives?: boolean;
      };
    }
    export interface V3SchemaBuilderOptions<Types extends SchemaTypes> {
      directives: never;
      /**
       * Store directives in `extensions.directives` as an object keyed by directive name.
       * Needed by most tools that use `@graphql-tools/utils` 10.4 or later, and by `@apollo/subgraph` 2.15 or later
       */
      useGraphQLToolsUnorderedDirectives?: boolean;
    }

    export interface EnumTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      Values extends EnumValues<Types> = EnumValues<Types>,
    > extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'ENUM'>;
    }

    export interface ObjectTypeOptions<Types extends SchemaTypes = SchemaTypes, Shape = unknown>
      extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'OBJECT'>;
    }

    export interface RootTypeOptions<Types extends SchemaTypes, Type extends RootName>
      extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'OBJECT'>;
    }

    export interface InputObjectTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      Fields extends InputFieldMap = InputFieldMap,
    > extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'INPUT_OBJECT'>;
    }

    export interface InterfaceTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      Shape = unknown,
      Interfaces extends InterfaceParam<Types>[] = InterfaceParam<Types>[],
    > extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'INTERFACE'>;
    }

    export interface UnionTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      Member extends ObjectParam<Types> = ObjectParam<Types>,
    > extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'UNION'>;
    }

    export interface ScalarTypeOptions<
      Types extends SchemaTypes = SchemaTypes,
      ScalarInputShape = unknown,
      ScalarOutputShape = unknown,
    > extends BaseTypeOptions<Types> {
      directives?: DirectivesOption<Types, 'SCALAR'>;
    }

    export interface FieldOptions<
      Types extends SchemaTypes = SchemaTypes,
      ParentShape = unknown,
      Type extends TypeParam<Types> = TypeParam<Types>,
      Nullable extends FieldNullability<Type> = FieldNullability<Type>,
      Args extends InputFieldMap = InputFieldMap,
      ResolveShape = unknown,
      ResolveReturnShape = unknown,
    > {
      directives?: DirectivesOption<Types, 'FIELD_DEFINITION'>;
    }

    export interface InputObjectFieldOptions<
      Types extends SchemaTypes = SchemaTypes,
      Type extends InputType<Types> | [InputType<Types>] = InputType<Types> | [InputType<Types>],
      Req extends FieldRequiredness<Type> = FieldRequiredness<Type>,
    > {
      directives?: DirectivesOption<Types, 'INPUT_FIELD_DEFINITION'>;
    }

    export interface ArgFieldOptions<
      Types extends SchemaTypes = SchemaTypes,
      Type extends InputType<Types> | [InputType<Types>] = InputType<Types> | [InputType<Types>],
      Req extends FieldRequiredness<Type> = FieldRequiredness<Type>,
    > {
      directives?: DirectivesOption<Types, 'ARGUMENT_DEFINITION'>;
    }

    export interface EnumValueConfig<Types extends SchemaTypes = SchemaTypes> {
      directives?: DirectivesOption<Types, 'ENUM_VALUE'>;
    }

    export interface BuildSchemaOptions<Types extends SchemaTypes> {
      schemaDirectives?: DirectivesOption<Types, 'SCHEMA'>;
    }
  }
}
