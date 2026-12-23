import {
  FieldBuilder,
  type InterfaceParam,
  type MaybePromise,
  ObjectRef,
  RootFieldBuilder,
  type SchemaTypes,
} from '@pothos/core';
import type { GraphQLResolveInfo } from 'graphql';
import type {
  ExternalEntityOptions,
  FieldSet,
  Selection,
  SelectionFromShape,
  selectionShapeKey,
} from './types.js';
import { addUsedDirectives, type DirectiveOption, keyDirective, mergeDirectives } from './util.js';

export const providesMap = new WeakMap<{}, string>();

export class ExternalEntityRef<
  Types extends SchemaTypes,
  Shape extends object,
  Key extends Selection<object>,
> extends ObjectRef<Types, Shape> {
  override kind = 'Object' as const;

  builder!: PothosSchemaTypes.SchemaBuilder<Types>;

  private key?: Key | Key[];

  private resolveReference?: (
    parent: object,
    context: Types['Context'],
    info: GraphQLResolveInfo,
  ) => MaybePromise<Shape | null | undefined>;

  constructor(
    builder: PothosSchemaTypes.SchemaBuilder<Types>,
    name: string,
    {
      key,
      resolveReference,
    }: {
      key?: Key | Key[];
      resolveReference?: (
        parent: Key[typeof selectionShapeKey],
        context: Types['Context'],
        info: GraphQLResolveInfo,
      ) => MaybePromise<Shape | null | undefined>;
    },
  ) {
    super(name);

    // Non-enumerable so deep merging schema extensions doesn't recurse through the builder
    Object.defineProperty(this, 'builder', {
      value: builder,
      enumerable: false,
      writable: true,
      configurable: true,
    });
    this.key = key;
    this.resolveReference = resolveReference;
  }

  implement<const Interfaces extends InterfaceParam<Types>[]>({
    fields,
    externalFields,
    directives,
    ...options
  }: ExternalEntityOptions<Types, Shape, Interfaces>) {
    addUsedDirectives(this.builder, [{ name: 'extends' }, { name: 'key' }]);
    this.builder.objectType(this as unknown as ObjectRef<Types, unknown>, {
      ...(options as {} as PothosSchemaTypes.ObjectTypeOptions<Types, Shape>),
      name: this.name,
      directives: mergeDirectives(this.builder, directives as DirectiveOption | undefined, [
        ...(this.key ? keyDirective(this.key) : []),
        { name: 'extends', args: {} },
      ]) as PothosSchemaTypes.ObjectTypeOptions<Types, Shape>['directives'],
      fields: () => ({
        ...externalFields?.(
          new RootFieldBuilder(this.builder, 'ExternalEntity', 'Object') as never,
        ),
        ...fields?.(new FieldBuilder(this.builder, 'ExtendedEntity', 'Object') as never),
      }),
      extensions: {
        ...options.extensions,
        apollo: {
          ...(options.extensions?.apollo as {}),
          subgraph: {
            ...(options.extensions?.apollo as { subgraph: {} })?.subgraph,
            resolveReference: this.resolveReference,
          },
        },
      },
    });

    return this;
  }

  provides<T extends object>(selection: FieldSet<T> | SelectionFromShape<T>) {
    const ref = Object.create(this) as ExternalEntityRef<Types, Shape & T, Key>;

    providesMap.set(ref, selection);
    this.builder.configStore.associateParamWithRef(ref, this);

    return ref;
  }
}
