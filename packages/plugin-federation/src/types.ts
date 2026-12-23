import './global-types.js';
import type {
  FieldMap,
  FieldRef,
  GenericFieldRef,
  InputListRef,
  InterfaceParam,
  SchemaTypes,
} from '@pothos/core';

export const selectionShapeKey = Symbol.for('Pothos.federationSelectionKey');

declare const fieldSetShapeKey: unique symbol;

/**
 * A branded selection string for `Shape` that bypasses the `SelectionFromShape` checks.
 *
 * `SelectionFromShape` can not express every valid FieldSet (e.g. selections that
 * require inline fragments to select through a union or interface field). Casting a
 * string to `FieldSet<Shape>` allows it to be passed anywhere a selection for `Shape`
 * is expected, replacing the generic argument entirely:
 *
 * ```ts
 * builder.selection(
 *   'media { ... on Image { url } ... on Video { url } }' as FieldSet<{ media: Media[] }>,
 * )
 * ```
 */
export type FieldSet<Shape extends object = object> = string & {
  readonly [fieldSetShapeKey]: Shape;
};

export type EntityObjectFieldsShape<Types extends SchemaTypes, Shape, Fields extends FieldMap> = (
  t: PothosSchemaTypes.FieldBuilder<Types, Shape, 'EntityObject'>,
) => Fields;

export type ShapeFromField<T extends GenericFieldRef> = T extends FieldRef<infer U> ? U : never;

export type ExternalEntityOptions<
  Types extends SchemaTypes,
  Shape extends object,
  Interfaces extends InterfaceParam<Types>[],
> = Omit<
  | PothosSchemaTypes.ObjectTypeOptions<Types, Shape>
  | PothosSchemaTypes.ObjectTypeWithInterfaceOptions<Types, Shape, Interfaces>,
  'extends' | 'fields'
> & {
  /** External refs always add `@extends` */
  extends?: undefined;
  externalFields?: ExternalFieldsShape<Types, {}>;
  fields?: ExtendedEntityFieldsShape<Types, Shape>;
};

export type ExtendedEntityFieldsShape<Types extends SchemaTypes, Shape> = (
  t: PothosSchemaTypes.FieldBuilder<Types, Shape, 'ExtendedEntity'>,
) => FieldMap;

export type ExternalFieldsShape<Types extends SchemaTypes, Fields extends FieldMap> = (
  t: PothosSchemaTypes.RootFieldBuilder<Types, unknown, 'ExternalEntity'>,
) => Fields;

export type ShapeFromExternalFields<Fields extends FieldMap> = {
  [K in keyof Fields]: ShapeFromField<Fields[K]> extends Date | boolean | number | string
    ? ShapeFromField<Fields[K]>
    : unknown;
};

type NonNullableNonList<T> =
  NonNullable<T> extends Array<infer U> ? NonNullable<U> : NonNullable<T>;

export type SelectionFromShape<Shape, Space extends string = ''> =
  {} extends Required<Shape>
    ? ''
    : {
        [K in keyof Shape]-?: Omit<Shape, K> extends infer R
          ? NonNullableNonList<Shape[K]> extends object
            ? `${Space}${K & string} { ${NonNullableNonList<Shape[K]> extends infer T
                ? SelectionFromShape<T>
                : never} }${SelectionFromShape<R, ' '>}`
            : `${Space}${K & string}${SelectionFromShape<R, ' '>}`
          : never;
      }[keyof Shape];

export interface Selection<Shape extends object> {
  selection: string;
  [selectionShapeKey]: Shape;
}

export interface KeyDirective<Shape extends object, Resolvable extends boolean = true>
  extends Selection<Shape> {
  resolvable?: Resolvable;
}

export type FromContextOption<Type, Shape> = null extends Shape
  ? Type extends InputListRef<SchemaTypes, unknown> | [unknown]
    ? null extends NonNullable<Shape>[number & keyof NonNullable<Shape>]
      ? `$${string}`
      : 'fromContext list items must be nullable'
    : `$${string}`
  : 'fromContext arguments must be nullable';

type ConnectMethod = 'DELETE' | 'GET' | 'PATCH' | 'POST' | 'PUT';

export type ConnectHeader = { name: string } & (
  | { from: string; value?: undefined }
  | { from?: undefined; value: string }
);

export type ConnectHTTP = {
  [Method in ConnectMethod]: { [K in Method]: string } & {
    [K in Exclude<ConnectMethod, Method>]?: undefined;
  };
}[ConnectMethod] & {
  body?: string;
  headers?: ConnectHeader[];
  path?: string;
  queryParams?: string;
};

export interface ConnectErrors {
  message?: string;
  extensions?: string;
}

/** Arguments for the `@connect` directive */
export interface ConnectDirective {
  /** The name of one of the `connectors.sources` passed to `toSubGraphSchema` */
  source?: string;
  id?: string;
  /** Can only be omitted with connect v0.4 or later */
  http?: ConnectHTTP;
  selection: string;
  /** Only allowed for fields of the Query type */
  entity?: boolean;
  batch?: { maxSize?: number };
  errors?: ConnectErrors;
  isSuccess?: string;
}

/** Arguments for `@connect` on types, which are always resolved as entities */
export type ConnectTypeDirective = ConnectDirective & { entity?: undefined };

/** Arguments for the `@source` directive */
export interface ConnectSource {
  name: string;
  http: {
    baseURL: string;
    headers?: ConnectHeader[];
    path?: string;
    queryParams?: string;
  };
  errors?: ConnectErrors;
  isSuccess?: string;
}
