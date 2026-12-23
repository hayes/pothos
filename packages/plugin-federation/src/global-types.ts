import '@pothos/plugin-directives';
import type {
  FieldNullability,
  FieldRequiredness,
  InferredFieldOptionsByKind,
  InputFieldMap,
  InputShapeFromTypeParam,
  InputType,
  MaybePromise,
  Resolver,
  RootName,
  SchemaTypes,
  ShapeFromTypeParam,
  TypeParam,
} from '@pothos/core';
import type { GraphQLResolveInfo, GraphQLSchema } from 'graphql';
import type { ExternalEntityRef } from './external-ref.js';
import type {
  ConnectDirective,
  ConnectSource,
  ConnectTypeDirective,
  FieldSet,
  FromContextOption,
  KeyDirective,
  PothosFederationPlugin,
  Selection,
  SelectionFromShape,
  selectionShapeKey,
} from './index.js';

declare global {
  export namespace PothosSchemaTypes {
    export interface Plugins<Types extends SchemaTypes> {
      federation: PothosFederationPlugin<Types>;
    }

    export interface PothosKindToGraphQLType {
      ExtendedEntity: 'Object';
      ExternalEntity: 'Object';
      EntityObject: 'Object';
    }

    export interface FieldOptionsByKind<
      Types extends SchemaTypes,
      ParentShape,
      Type extends TypeParam<Types>,
      Nullable extends FieldNullability<Type>,
      Args extends InputFieldMap,
      ResolveShape,
      ResolveReturnShape,
    > {
      ExtendedEntity: ObjectFieldOptions<
        Types,
        ParentShape & ResolveShape,
        Type,
        Nullable,
        Args,
        ResolveReturnShape
      > & {
        /** Adds `@requires` with a selection of external fields, which are added to the resolver's parent */
        requires?: Selection<ResolveShape & object>;
      } & InferredFieldOptionsByKind<
          Types,
          Types['InferredFieldOptionsKind'],
          ParentShape & ResolveShape,
          Type,
          Nullable,
          Args,
          ResolveReturnShape
        >;
      ExternalEntity: ObjectFieldOptions<
        Types,
        ParentShape,
        Type,
        Nullable,
        Args,
        ResolveReturnShape
      >;

      EntityObject: ObjectFieldOptions<
        Types,
        ParentShape,
        Type,
        Nullable,
        Args,
        ResolveReturnShape
      > & {
        resolve: Resolver<
          ParentShape,
          Args,
          Types['Context'],
          Type extends [unknown]
            ? ((ShapeFromTypeParam<Types, Type, false> & unknown[])[number] & ResolveShape)[]
            : ResolveShape & ShapeFromTypeParam<Types, Type, false>,
          ResolveReturnShape
        >;
      };
    }

    export interface SchemaBuilder<Types extends SchemaTypes> {
      externalRef: <
        KeySelection extends Selection<object>,
        Shape extends object = KeySelection[typeof selectionShapeKey],
      >(
        name: string,
        key?: KeySelection | KeySelection[],
        resolveReference?: (
          parent: KeySelection[typeof selectionShapeKey],
          context: Types['Context'],
          info: GraphQLResolveInfo,
        ) => MaybePromise<Shape | null | undefined>,
      ) => ExternalEntityRef<Types, Shape, KeySelection>;

      selection: <Shape extends object>(
        selection: FieldSet<Shape> | SelectionFromShape<Shape>,
      ) => Selection<Shape>;

      keyDirective: <Shape extends object, Resolvable extends boolean = true>(
        key: Selection<Shape>,
        resolvable?: Resolvable,
      ) => KeyDirective<Shape, Resolvable>;

      toSubGraphSchema: (
        options: BuildSchemaOptions<Types> & {
          /** The federation version to link. Defaults to v2.6, or the lowest later version that supports the directives in your schema */
          linkUrl?: string;
          composeDirectives?: `@${string}`[];
          /** The federation directives to import. Defaults to the directives used in your schema */
          federationDirectives?: string[];
          /** Adds `@tag` to the schema (federation v2.3) */
          tag?: string[] | string;
          connectors?: {
            /** The connect version to link. Defaults to v0.4 */
            linkUrl?: string;
            /** Adds a `@source` for each entry */
            sources?: ConnectSource[];
          };
        },
      ) => GraphQLSchema;

      asEntity: <
        Param extends InterfaceRef<Types, unknown> | ObjectRef<Types, unknown>,
        KeySelection extends Selection<object>,
      >(
        param: Param,
        options: {
          key: KeySelection | KeySelection[];
          resolveReference: (
            parent: KeySelection[typeof selectionShapeKey],
            context: Types['Context'],
            info: GraphQLResolveInfo,
          ) => MaybePromise<ShapeFromTypeParam<Types, Param, true>>;
          interfaceObject?: Param extends ObjectRef<Types, unknown> ? boolean : never;
        },
      ) => void;
    }

    export interface UserSchemaTypes {
      FederationScopes: unknown;
      FederationPolicies: unknown;
    }

    export interface ExtendDefaultTypes<PartialTypes extends Partial<UserSchemaTypes>> {
      FederationScopes: string extends PartialTypes['FederationScopes']
        ? string
        : PartialTypes['FederationScopes'];
      FederationPolicies: string extends PartialTypes['FederationPolicies']
        ? string
        : PartialTypes['FederationPolicies'];
    }

    export interface ObjectTypeOptions<Types extends SchemaTypes, Shape> {
      shareable?: boolean;
      authenticated?: boolean;
      requiresScopes?: Types['FederationScopes'][][];
      policy?: Types['FederationPolicies'][][];
      cost?: number;
      /** Marks every field of this type as `@external` */
      external?: boolean;
      /** Adds `@extends`, which Federation 2 does not need */
      extends?: boolean;
      /** Names of the contexts this type provides (federation v2.8) */
      context?: string[] | string;
      /** Cache tag formats for this entity (federation v2.12) */
      cacheTag?: string[] | string;
      /** Resolves this type with a connector (connect v0.2) */
      connect?: ConnectTypeDirective | ConnectTypeDirective[];
    }

    export interface RootTypeOptions<Types extends SchemaTypes, Type extends RootName> {
      shareable?: boolean;
      authenticated?: boolean;
      requiresScopes?: Types['FederationScopes'][][];
      policy?: Types['FederationPolicies'][][];
      cost?: number;
      /** Names of the contexts this type provides (federation v2.8) */
      context?: string[] | string;
    }

    export interface UnionTypeOptions<Types extends SchemaTypes> {
      /** Names of the contexts this type provides (federation v2.8) */
      context?: string[] | string;
    }

    export interface InterfaceTypeOptions<Types extends SchemaTypes, Shape> {
      /** Adds `@extends`, which Federation 2 does not need */
      extends?: boolean;
      /** Names of the contexts this type provides (federation v2.8) */
      context?: string[] | string;
      authenticated?: boolean;
      requiresScopes?: Types['FederationScopes'][][];
      policy?: Types['FederationPolicies'][][];
    }

    export interface ScalarTypeOptions<Types extends SchemaTypes> {
      authenticated?: boolean;
      requiresScopes?: Types['FederationScopes'][][];
      policy?: Types['FederationPolicies'][][];
      cost?: number;
    }

    export interface EnumTypeOptions<Types extends SchemaTypes> {
      authenticated?: boolean;
      requiresScopes?: Types['FederationScopes'][][];
      policy?: Types['FederationPolicies'][][];
      cost?: number;
    }

    export interface BaseTypeOptions<Types extends SchemaTypes = SchemaTypes> {
      inaccessible?: boolean;
      tag?: string[] | string;
    }

    export interface EnumValueConfig<Types extends SchemaTypes> {
      inaccessible?: boolean;
      tag?: string[] | string;
      /** `@cost` is not allowed on enum values, set it on the enum instead */
      cost?: undefined;
    }

    export interface FieldOptions<
      Types extends SchemaTypes,
      ParentShape,
      Type extends TypeParam<Types>,
      Nullable extends FieldNullability<Type>,
      Args extends InputFieldMap,
      ResolveShape,
      ResolveReturnShape,
    > {
      shareable?: boolean;
      inaccessible?: boolean;
      override?: { from: string; label?: string };
      tag?: string[] | string;
      authenticated?: boolean;
      requiresScopes?: Types['FederationScopes'][][];
      policy?: Types['FederationPolicies'][][];
      cost?: number;
      listSize?: {
        assumedSize?: number;
        slicingArguments?: string[];
        sizedFields?: string[];
        requireOneSlicingArgument?: boolean;
      };
      /**
       * Adds `@provides` to a field that returns an interface or union. Use `ref.provides` for external entities.
       * The resolver must return the provided fields, which is not type checked.
       */
      provides?: Selection<object>;
      /** Cache tag formats for this root query field (federation v2.12) */
      cacheTag?: string[] | string;
      /** Resolves this field with a connector (connect v0.1) */
      connect?: ConnectDirective | ConnectDirective[];
    }

    export interface ArgFieldOptions<
      Types extends SchemaTypes = SchemaTypes,
      Type extends InputType<Types> | [InputType<Types>] = InputType<Types> | [InputType<Types>],
      Req extends FieldRequiredness<Type> = FieldRequiredness<Type>,
    > {
      /**
       * A context and selection, like `$user { id }`, the router uses to set this argument (federation v2.8).
       * The argument and any list items must be nullable, and it can not have a default value.
       */
      fromContext?: FromContextOption<Type, InputShapeFromTypeParam<Types, Type, Req>>;
    }

    export interface InputFieldOptions<
      Types extends SchemaTypes = SchemaTypes,
      Type extends InputType<Types> | [InputType<Types>] = InputType<Types> | [InputType<Types>],
      Req extends FieldRequiredness<Type> = FieldRequiredness<Type>,
    > {
      inaccessible?: boolean;
      tag?: string[] | string;
      cost?: number;
    }
  }
}
