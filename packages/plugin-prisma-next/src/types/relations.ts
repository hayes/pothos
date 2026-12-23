import type {
  CheckAsyncSelection,
  InferredFieldOptionKeys,
  InputFieldMap,
  InputShapeFromFields,
  MaybeAsyncSelection,
  MaybePromise,
  SchemaTypes,
} from '@pothos/core';
import type { RelationPredicate, ShorthandWhereFilter } from '@prisma/orm-family-sql/orm-client';
import type { GraphQLResolveInfo } from 'graphql';
import type { PrismaInterfaceRef } from '../interface-ref.js';
import type { PrismaObjectRef, PrismaPlanned } from '../object-ref.js';
import type {
  AnyContract,
  BareModelName,
  BaseModelKey,
  IsUnion,
  LoadedRow,
  ModelKey,
  NamespacedModelKey,
  NamespaceOf,
  ObjectBaseShape,
  RelationKeys,
  RelationsOfModel,
  Row,
  VariantModelKeys,
  VariantValue,
} from './models.js';
import type { OrderByColumnsCheck, RelationQueryOrderBy } from './order-by.js';

export type RelatedModel<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
> = RelationsOfModel<Types['PrismaContract'], M>[R] extends {
  readonly to: {
    readonly model: infer To extends string;
    readonly namespace: infer Ns extends string;
  };
}
  ? NamespacedModelKey<Types['PrismaContract'], Ns, To> & ModelKey<Types>
  : never;

/** A relation's `type` may be the target model's ref or a variant's, which narrows the load. */
export type RelationTypeModel<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
> =
  | RelatedModel<Types, M, R>
  | Extract<VariantModelKeys<Types['PrismaContract'], RelatedModel<Types, M, R>>, ModelKey<Types>>;

export type IsToMany<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
> = RelationsOfModel<Types['PrismaContract'], M>[R] extends {
  readonly cardinality: '1:N' | 'N:M';
}
  ? true
  : false;

/** A loose contract has no literal cardinality, so this falls back to every relation. */
export type ToManyRelationKeys<Types extends SchemaTypes, M extends ModelKey<Types>> =
  string extends RelationKeys<Types, M>
    ? RelationKeys<Types, M>
    : {
        [R in RelationKeys<Types, M>]: IsToMany<Types, M, R> extends true ? R : never;
      }[RelationKeys<Types, M>];

export type DefaultRelationNullable<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
> =
  IsToMany<Types, M, R> extends true
    ? false
    : RelationsOfModel<Types['PrismaContract'], M>[R] extends {
          readonly nullable: infer Nullable extends boolean;
        }
      ? Nullable
      : true;

/**
 * A `where`, as a shorthand filter object or the ORM's predicate callback. A variant's rows load
 * through its base's collection narrowed to it, which filters by the columns of both.
 */
// A conditional rather than one `WhereOf` whose variant can be `undefined`, for which TypeScript
// computes the variance of `RelationPredicate` in every program, about 50,000 types.
export type RelationWhere<Types extends SchemaTypes, M extends ModelKey<Types>> = [
  BaseModelKey<Types['PrismaContract'], M>,
] extends [never]
  ? WhereOf<Types['PrismaContract'], M>
  : WhereOf<
      Types['PrismaContract'],
      BaseModelKey<Types['PrismaContract'], M>,
      VariantValue<Types['PrismaContract'], M>
    >;

type WhereOf<
  TContract extends AnyContract,
  M extends string,
  Variant extends string | undefined = undefined,
> =
  | ShorthandWhereFilter<TContract, NamespaceOf<TContract, M>, BareModelName<M>, Variant>
  | RelationPredicate<TContract, NamespaceOf<TContract, M>, BareModelName<M>, Variant>;

/** The options of a to-many relation's `query`. */
export type QueryKeys = 'where' | 'orderBy' | 'limit' | 'offset';

/** A to-many relation's literal `query`. */
export interface RelationQueryLiteral<Types extends SchemaTypes, M extends ModelKey<Types>> {
  where?: RelationWhere<Types, M>;
  orderBy?: RelationQueryOrderBy<Types, M>;
  limit?: number;
  offset?: number;
}

/**
 * A to-many relation's `query`: the literal, or a callback of the args and context returning it. A
 * to-one relation is loaded whole and takes no `query`.
 */
export type RelationQuery<
  Types extends SchemaTypes,
  ParentModel extends ModelKey<Types>,
  RelName extends RelationKeys<Types, ParentModel>,
  Args extends InputFieldMap,
  TypeModel extends ModelKey<Types> = RelatedModel<Types, ParentModel, RelName>,
> =
  IsToMany<Types, ParentModel, RelName> extends true
    ? // Both branches are the same: the condition keeps TypeScript from resolving the literal of
      // every relation while it still infers `TypeModel`, about 15% of a large schema's types.
      (
        [TypeModel] extends [RelatedModel<Types, ParentModel, RelName>]
          ? RelationQueryLiteral<Types, TypeModel>
          : RelationQueryLiteral<Types, TypeModel>
      ) extends infer Literal
      ?
          | Literal
          | ((
              args: InputShapeFromFields<Args>,
              context: Types['Context'],
            ) => MaybeAsyncSelection<Types, Literal | undefined>)
      : never
    : never;

export type PrismaRelationOptions<
  Types extends SchemaTypes,
  ParentModel extends ModelKey<Types>,
  RelName extends RelationKeys<Types, ParentModel>,
  Nullable extends boolean,
  Args extends InputFieldMap,
  RelatedShape,
  // The parent holds only what the type's `select` declared; a field's own `select` adds more.
  ParentShape = ObjectBaseShape<Types, ParentModel>,
  Query = RelationQuery<Types, ParentModel, RelName, Args>,
  TypeModel extends RelationTypeModel<Types, ParentModel, RelName> = RelationTypeModel<
    Types,
    ParentModel,
    RelName
  >,
> = Omit<
  PothosSchemaTypes.ObjectFieldOptions<
    Types,
    ParentShape,
    RelationRef<Types, ParentModel, RelName, RelatedShape>,
    Nullable,
    Args,
    RelatedShape
  >,
  'type' | 'resolve' | InferredFieldOptionKeys
> & {
  type?:
    | TypeModel
    | PrismaObjectRef<Types, TypeModel, RelatedShape>
    | PrismaInterfaceRef<Types, TypeModel, RelatedShape>;
  query?: Query &
    QueryAsyncCheck<Types, Query> &
    NoInfer<ExactQuery<Types, TypeModel, Query, QueryKeys>>;
  /**
   * What a non-null field does when its relation is null. `'error'` returns the null, so GraphQL
   * reports its non-null error. A function returns a replacement row or an error.
   */
  onNull?: RelationOnNull<Types, ParentShape, Args, TypeModel>;
};

/**
 * `CheckAsyncSelection` for a `query`. A callback returning `any`, such as the ORM's predicate
 * passed as the query, already fails as itself, so it isn't reported as async first.
 */
export type QueryAsyncCheck<Types extends SchemaTypes, Query> = [Query] extends [
  (...args: never[]) => infer Result,
]
  ? 0 extends 1 & Result
    ? unknown
    : CheckAsyncSelection<Types, Query>
  : CheckAsyncSelection<Types, Query>;

/** What a non-null `t.relation` does with a null relation. A replacement row must be planned. */
export type RelationOnNull<
  Types extends SchemaTypes,
  ParentShape,
  Args extends InputFieldMap,
  TypeModel extends ModelKey<Types>,
> =
  | 'error'
  | ((
      parent: ParentShape,
      args: InputShapeFromFields<Args>,
      context: Types['Context'],
      info: GraphQLResolveInfo,
    ) => MaybePromise<
      Error | PrismaPlanned<TypeModel | VariantModelKeys<Types['PrismaContract'], TypeModel>>
    >);

/**
 * Whether a to-one relation can resolve to null: the contract makes it nullable, or a variant
 * `type` filters out the rows of other variants.
 */
type RelationCanBeNull<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
  TypeModel,
> =
  IsToMany<Types, M, R> extends true
    ? false
    : [TypeModel] extends [RelatedModel<Types, M, R>]
      ? DefaultRelationNullable<Types, M, R>
      : true;

/**
 * Gives `t.relation` a second place to infer the name the caller wrote, and never narrows the
 * parameter: `RelName & RelationNameWritten<Written>` is `RelName`.
 */
export type RelationNameWritten<Written> = [Written] extends [unknown] ? unknown : Written;

/**
 * The arguments of `t.relation`: `options` is required, with `onNull`, when the field is non-null
 * and the relation can resolve to null. While the name is rejected, `RelName` is its constraint,
 * which `Written` is no member of, and `options` stays optional so the error is reported at the
 * name.
 */
export type RelationFieldArgs<
  Types extends SchemaTypes,
  ParentModel extends ModelKey<Types>,
  RelName extends RelationKeys<Types, ParentModel>,
  Nullable extends boolean,
  Args extends InputFieldMap,
  RelatedShape,
  ParentShape,
  Query,
  TypeModel extends RelationTypeModel<Types, ParentModel, RelName>,
  Written,
  Options = PrismaRelationOptions<
    Types,
    ParentModel,
    RelName,
    Nullable,
    Args,
    RelatedShape,
    ParentShape,
    Query,
    TypeModel
  >,
> =
  true extends IsUnion<RelName>
    ? [options?: Options]
    : [Written] extends [RelName]
      ? [Nullable, RelationCanBeNull<Types, ParentModel, RelName, TypeModel>] extends [false, true]
        ? [options: Options & { onNull: RelationOnNull<Types, ParentShape, Args, TypeModel> }]
        : [options?: Options]
      : [options?: Options];

/**
 * `Query` is inferred from the literal rather than checked, and a callback's result gets no excess
 * property check, so unknown keys and what `where` and `orderBy` can't take need rejecting in both.
 * While `Query` is still uninferred it is its constraint, which includes `undefined`, and a check
 * then would hide the option's contextual types.
 */
export type ExactQuery<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  Query,
  Known extends PropertyKey,
> = undefined extends Query
  ? unknown
  : Query extends (...args: infer Args) => infer Result
    ? (
        ...args: Args
      ) => MaybePromise<QueryLiteralCheck<Types, M, Awaited<Result>, Known> | undefined>
    : QueryLiteralCheck<Types, M, Query, Known>;

type UnknownQueryKeys<Literal, Known extends PropertyKey> = Exclude<
  Literal extends unknown ? keyof Literal : never,
  Known
>;

/**
 * A `query` of a root field or connection: a literal, or a callback of the args and context
 * returning one. `Literal` is inferred, which leaves the callback's `args` typed, and checked for
 * unknown keys and what `where` and `orderBy` can't take, which a callback's result gets no excess
 * property check for. The check sits beside the whole option, since beside `Literal` it stops TS
 * 5.9 and 6 inferring it, and takes the option's form, so a callback's error names the key rather
 * than the callback.
 */
export type QueryOption<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  ArgsShape,
  Literal,
  Known extends PropertyKey,
  Check = QueryLiteralCheck<Types, M, Literal, Known>,
> = (Literal | ((args: ArgsShape, context: Types['Context']) => Literal | undefined)) &
  NoInfer<Check | ((args: ArgsShape, context: Types['Context']) => Check | undefined)>;

type QueryLiteralCheck<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  Literal,
  Known extends PropertyKey,
> = ExactQueryLiteral<Literal, Known> &
  WhereColumnsCheck<Types, M, Literal> &
  OrderByColumnsCheck<Types, M, Literal>;

/** A literal's `where` in its shorthand form. */
type WhereShorthand<Literal> = Literal extends { readonly where?: infer Where }
  ? Exclude<Where, ((...args: never[]) => unknown) | null | undefined>
  : never;

/** Whether `Where` always has key `K`, with a value that can be undefined. */
export type MayBeUndefined<Where, K extends keyof Where> =
  {} extends Pick<Where, K> ? false : [Where[K]] extends [{} | null] ? false : true;

export type UndefinedFilterHint =
  "A filter's value can't be undefined. Leave the filter out, or pass null to match rows without a value";

type UndefinedFilters<Where> = Where extends unknown
  ? { [K in keyof Where]-?: MayBeUndefined<Where, K> extends true ? K : never }[keyof Where]
  : never;

type UnknownFilters<Types extends SchemaTypes, M extends ModelKey<Types>, Where> = Exclude<
  Where extends unknown ? keyof Where : never,
  keyof Row<Types, M>
>;

/**
 * Rejects what the ORM throws for in a `query` literal's shorthand `where`: a column `M` doesn't
 * have, and a value that can be undefined. A computed key widens to `string` and is checked when
 * the request runs.
 */
type WhereColumnsCheck<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  Literal,
  Unknown = UnknownFilters<Types, M, WhereShorthand<Literal>>,
  Undefined = UndefinedFilters<WhereShorthand<Literal>>,
> = [Unknown | Undefined] extends [never]
  ? unknown
  : string extends Unknown
    ? unknown
    : {
        readonly where: {
          readonly [K in (Unknown | Undefined) & string]: K extends Unknown
            ? never
            : UndefinedFilterHint;
        };
      };

/** A `prismaField`'s `query`, which takes the same options as a to-many relation's. */
// An alias rather than an interface, for the same reason as `ConnectionQueryLiteral`.
export type FieldQueryLiteral<Types extends SchemaTypes, M extends ModelKey<Types>> = {
  where?: RelationWhere<Types, M>;
  orderBy?: RelationQueryOrderBy<Types, M>;
  limit?: number;
  offset?: number;
};

/** `Literal`'s unknown keys as required `never` properties, which no object has. */
type ExactQueryLiteral<Literal, Known extends PropertyKey> = [
  UnknownQueryKeys<Literal, Known>,
] extends [never]
  ? unknown
  : {
      readonly [K in UnknownQueryKeys<Literal, Known>]: never;
    };

/** Planned rows of a relation, as a list for a to-many relation and nullable as the field is. */
export type RelationFieldShape<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
  Nullable extends boolean,
> =
  | (IsToMany<Types, M, R> extends true
      ? readonly LoadedRow<Types, RelatedModel<Types, M, R>>[]
      : LoadedRow<Types, RelatedModel<Types, M, R>>)
  | (Nullable extends true ? null : never);

type RelationRef<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
  RelatedShape,
> =
  IsToMany<Types, M, R> extends true
    ? [PrismaObjectRef<Types, RelatedModel<Types, M, R>, RelatedShape>]
    : PrismaObjectRef<Types, RelatedModel<Types, M, R>, RelatedShape>;
