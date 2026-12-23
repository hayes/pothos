import type {
  InferredFieldOptionKeys,
  InputFieldMap,
  InputShapeFromFields,
  MaybeAsyncSelection,
  SchemaTypes,
} from '@pothos/core';
import type { ModelKey, ObjectBaseShape, RelationKeys } from './models.js';
import type { ExactQuery, QueryAsyncCheck, RelatedModel, RelationWhere } from './relations.js';

/** The literal `query` of a count: a `where`, as a shorthand filter or the ORM's predicate. */
export interface RelationCountQueryLiteral<Types extends SchemaTypes, M extends ModelKey<Types>> {
  where?: RelationWhere<Types, M>;
}

/** A count's `query`: the literal, or a callback of the args and context returning it. */
export type RelationCountQuery<
  Types extends SchemaTypes,
  M extends ModelKey<Types>,
  R extends RelationKeys<Types, M>,
  Args extends InputFieldMap,
> =
  | RelationCountQueryLiteral<Types, RelatedModel<Types, M, R>>
  | ((
      args: InputShapeFromFields<Args>,
      context: Types['Context'],
    ) => MaybeAsyncSelection<
      Types,
      RelationCountQueryLiteral<Types, RelatedModel<Types, M, R>> | undefined
    >);

export type PrismaRelationCountOptions<
  Types extends SchemaTypes,
  ParentModel extends ModelKey<Types>,
  RelName extends RelationKeys<Types, ParentModel>,
  Args extends InputFieldMap,
  ParentShape = ObjectBaseShape<Types, ParentModel>,
  Query = RelationCountQuery<Types, ParentModel, RelName, Args>,
> = Omit<
  PothosSchemaTypes.ObjectFieldOptions<Types, ParentShape, 'Int', false, Args, number>,
  'type' | 'resolve' | 'select' | 'nullable' | InferredFieldOptionKeys
> & {
  query?: Query &
    QueryAsyncCheck<Types, Query> &
    NoInfer<ExactQuery<Types, RelatedModel<Types, ParentModel, RelName>, Query, 'where'>>;
  /** A count is never null. */
  nullable?: false;
};
