import {
  createContextCache,
  type InterfaceRef,
  isThenable,
  type MaybePromise,
  type ObjectRef,
  PothosSchemaError,
  type SchemaTypes,
} from '@pothos/core';
import { fieldKey, forExecution, Plan, setRowMappings } from '@pothos/selection-mapper';
import type { GraphQLResolveInfo } from 'graphql';
import type { PrismaDelegate, SelectionMap } from './types.js';
import { type PrismaNode, type PrismaPlayedPlan, prismaAdapter } from './util/adapter.js';
import { getDelegateFromModel, getModel } from './util/datamodel.js';
import { InternalError } from './util/errors.js';
import { getClient } from './util/get-client.js';
import type { FieldMap } from './util/relation-map.js';

interface ResolvablePromise<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (err: unknown) => void;
}

interface StagedBatch {
  root: PrismaNode;
  models: Map<object, ResolvablePromise<Record<string, unknown> | null>>;
}

type FindUnique = (model: Record<string, unknown>, ctx: {}) => MaybePromise<unknown>;

/** A `findUnique` Pothos derived from the model's keys, rather than one the type defined. */
type DefaultFindUnique = ((model: Record<string, unknown>) => {}) & {
  keyFields: readonly string[];
};

/**
 * How many key values one `findMany` filters by. Prisma's SQLite limit is 999 parameters, which
 * leaves some for the filters a client extension adds.
 */
const MAX_KEY_PARAMETERS = 900;

export class ModelLoader {
  context: object;

  builder: PothosSchemaTypes.SchemaBuilder<never>;

  findUnique: FindUnique;

  modelName: string;

  /** The fields to batch rows by with `findMany`, or null when each row uses `findUnique`. */
  findManyKey: readonly string[] | null;

  maxBatchSize: number;

  // One parent-row plan per `fieldKey` per execution, played where it is made since it is never
  // played behind another selection; a promise while a select beneath the field is async. Kept
  // per execution (see `forExecution`), so neither an operation sharing the context nor a later
  // subscription event reloads with another's plan.
  queryCache = new WeakMap<object, Map<string, MaybePromise<PrismaPlayedPlan>>>();

  // Each batch owns the node it accumulates into, so nothing a cached play holds is changed by a
  // row joining the batch.
  staged = new Set<StagedBatch>();

  tick = Promise.resolve();

  constructor(
    context: object,
    builder: PothosSchemaTypes.SchemaBuilder<never>,
    modelName: string,
    findUnique: FindUnique,
  ) {
    this.context = context;
    this.builder = builder;
    this.findUnique = findUnique;
    this.modelName = modelName;
    this.findManyKey =
      (builder.options.prisma.batchReloadsWithFindMany &&
        (findUnique as Partial<DefaultFindUnique>).keyFields) ||
      null;
    this.maxBatchSize = this.findManyKey
      ? Math.floor(MAX_KEY_PARAMETERS / this.findManyKey.length)
      : Number.POSITIVE_INFINITY;
  }

  static forRef<Types extends SchemaTypes>(
    ref: InterfaceRef<Types, unknown> | ObjectRef<Types, unknown>,
    modelName: string,
    findUnique: FindUnique | null | undefined,
    builder: PothosSchemaTypes.SchemaBuilder<Types>,
  ) {
    return createContextCache(
      (model) =>
        new ModelLoader(
          model,
          builder as never,
          modelName,
          findUnique === null
            ? () => {
                throw new InternalError(`Missing findUnique for ${ref.name}`);
              }
            : (findUnique ??
                ModelLoader.getFindUnique(ModelLoader.getDefaultFindBy(ref, modelName, builder))),
        ),
    );
  }

  static getFindUnique(
    findBy:
      | string
      | {
          name: string | null;
          fields: string[];
        },
  ): DefaultFindUnique {
    const keyFields = typeof findBy === 'string' ? [findBy] : findBy.fields;

    const findUnique = (parent: Record<string, unknown>) => {
      const key = Object.fromEntries(keyFields.map((field) => [field, parent[field]]));

      return typeof findBy === 'string' ? key : { [findBy.name ?? keyFields.join('_')]: key };
    };

    return Object.assign(findUnique, { keyFields });
  }

  static getDefaultFindBy<Types extends SchemaTypes>(
    ref: InterfaceRef<Types, unknown> | ObjectRef<Types, unknown>,
    modelName: string,
    builder: PothosSchemaTypes.SchemaBuilder<Types>,
  ) {
    const model = getModel(modelName, builder);
    const idField = model.fields.find((field) => field.isId);
    const uniqueField = model.fields.find((field) => field.isRequired && field.isUnique);
    const uniqueIndex = model.uniqueIndexes.find((idx) =>
      idx.fields.every((field) => model.fields.find((f) => f.name === field)?.isRequired),
    );

    let findBy:
      | string
      | {
          name: string | null;
          fields: string[];
        }
      | undefined;

    if (model.primaryKey) {
      findBy = model.primaryKey;
    } else if (idField) {
      findBy = idField.name;
    } else if (uniqueField) {
      findBy = uniqueField.name;
    } else if (uniqueIndex) {
      findBy = uniqueIndex;
    }

    if (!findBy) {
      throw new PothosSchemaError(`Missing findUnique for ${ref.name}`);
    }

    return findBy;
  }

  static getDefaultIDSelection<Types extends SchemaTypes>(
    ref: InterfaceRef<Types, unknown> | ObjectRef<Types, unknown>,
    modelName: string,
    builder: PothosSchemaTypes.SchemaBuilder<Types>,
  ): Record<string, boolean> {
    const findBy = ModelLoader.getDefaultFindBy(ref, modelName, builder);

    if (typeof findBy === 'string') {
      return { [findBy]: true };
    }

    const result: Record<string, boolean> = {};

    for (const field of findBy.fields) {
      result[field] = true;
    }

    return result;
  }

  static getCursorSelection<Types extends SchemaTypes>(
    ref: InterfaceRef<Types, unknown> | ObjectRef<Types, unknown>,
    modelName: string,
    cursor: string,
    builder: PothosSchemaTypes.SchemaBuilder<Types>,
  ): Record<string, boolean> {
    const model = getModel(modelName, builder);
    const field = model.fields.find((field) => field.name === cursor);

    if (field) {
      return { [field.name]: true };
    }
    const index = [model.primaryKey, ...model.uniqueIndexes]
      .filter(Boolean)
      .find((idx) => (idx!.name ?? idx!.fields.join('_')) === cursor);

    if (!index) {
      throw new PothosSchemaError(`Can't find "${cursor}" field or index for ${ref.name}`);
    }

    const selection: Record<string, boolean> = {};

    for (const column of index.fields) {
      selection[column] = true;
    }

    return selection;
  }

  static getFindUniqueForField<Types extends SchemaTypes>(
    ref: InterfaceRef<Types, unknown> | ObjectRef<Types, unknown>,
    modelName: string,
    fieldName: string,
    builder: PothosSchemaTypes.SchemaBuilder<Types>,
  ): DefaultFindUnique {
    const model = getModel(modelName, builder);

    const uniqueIndex = model.uniqueIndexes.find(
      (idx) => (idx.name ?? idx.fields.join('_')) === fieldName,
    );

    let findBy:
      | string
      | {
          name: string | null;
          fields: string[];
        }
      | undefined;

    if (model.fields.some((field) => field.name === fieldName)) {
      findBy = fieldName;
    } else if (
      model.primaryKey &&
      (model.primaryKey?.name ?? model.primaryKey?.fields.join('_')) === fieldName
    ) {
      findBy = model.primaryKey;
    } else if (uniqueIndex) {
      findBy = uniqueIndex;
    }

    if (!findBy) {
      throw new PothosSchemaError(`Unable to find field or index for ${fieldName} of ${ref.name}`);
    }

    return ModelLoader.getFindUnique(findBy);
  }

  getSelection(info: GraphQLResolveInfo) {
    const plans = forExecution(this.queryCache, info);
    const key = fieldKey(info.parentType.name, info);
    let plan = plans.get(key);
    if (!plan) {
      plan = Plan.forParentRow(prismaAdapter, {
        context: this.context,
        info,
        skipDeferredFragments: this.builder.options.prisma.skipDeferredFragments ?? true,
      });
      plans.set(key, plan);
    }

    return plan;
  }

  /**
   * `model` reloaded with the selection of the field `info` resolves. A synchronous selection
   * stages synchronously, so every row resolved in a tick joins the same batch; only a selection
   * with an async select beneath the field waits for it.
   */
  loadSelection(info: GraphQLResolveInfo, model: object): Promise<Record<string, unknown> | null> {
    const selection = this.getSelection(info);

    return isThenable(selection)
      ? selection.then((settled) => this.loadWith(settled, info, model))
      : this.loadWith(selection, info, model);
  }

  private loadWith(played: PrismaPlayedPlan, info: GraphQLResolveInfo, model: object) {
    return this.stageQuery(played, model).then((result) => {
      if (result) {
        const mapping = played.mappings[`${info.parentType.name}@${info.path.key}`];

        if (mapping) {
          // This plan loaded `result` alone, so its mappings are the row's, not the field's: a
          // sibling row of the same list that the planned query did load must keep answering
          // from the plan.
          setRowMappings(this.context, info, mapping.nested);
        }
      }

      return result;
    });
  }

  /** The filtered count of `relation` for `model`, batched like any other reload. */
  loadCount(
    fieldMap: FieldMap,
    relation: string,
    count: true | SelectionMap,
    model: object,
  ): Promise<number> {
    const root = prismaAdapter.createNode(fieldMap);
    prismaAdapter.mergeQuery(root, {
      select: { _count: { select: { [relation]: count } } },
    });

    return this.stageQuery({ root }, model).then(
      (row) => (row as { _count: Record<string, number> })._count[relation],
    );
  }

  stageQuery(played: Pick<PrismaPlayedPlan, 'root'>, model: object) {
    for (const entry of this.staged) {
      if (entry.models.size >= this.maxBatchSize && !entry.models.has(model)) {
        continue;
      }

      // Node to node: the batch takes the field's play whole, never through a query.
      if (prismaAdapter.canMergeNode(entry.root, played.root)) {
        prismaAdapter.mergeNode(entry.root, played.root);

        if (!entry.models.has(model)) {
          entry.models.set(model, createResolvablePromise<Record<string, unknown> | null>());
        }

        return entry.models.get(model)!.promise;
      }
    }

    return this.initLoad(played, model);
  }

  initLoad(played: Pick<PrismaPlayedPlan, 'root'>, initialModel: {}) {
    const delegate = getDelegateFromModel(
      getClient(this.builder, this.context as never),
      this.modelName,
    );

    const models = new Map<object, ResolvablePromise<Record<string, unknown> | null>>();

    const promise = createResolvablePromise<Record<string, unknown> | null>();
    models.set(initialModel, promise);

    const root = prismaAdapter.createNode(played.root.model);

    prismaAdapter.mergeNode(root, played.root);

    // Rows are matched to their parents by these. Null columns already select every field.
    for (const field of this.findManyKey ?? []) {
      root.columns?.add(field);
    }

    const entry = {
      models,
      root,
    };

    this.staged.add(entry);

    const nextTick = createResolvablePromise<void>();
    this.tick.then(() => {
      this.staged.delete(entry);

      const rejectBatch = (error: unknown) => {
        for (const { reject } of entry.models.values()) {
          reject(error);
        }
      };

      const load = (where: {}) =>
        delegate.findUniqueOrThrow
          ? delegate.findUniqueOrThrow({
              ...prismaAdapter.toQuery(entry.root),
              where: { ...where },
            } as never)
          : delegate.findUnique({
              rejectOnNotFound: true,
              ...prismaAdapter.toQuery(entry.root),
              where: { ...where },
            } as never);

      if (this.findManyKey) {
        this.loadMany(delegate, this.findManyKey, entry).catch(rejectBatch);

        return;
      }

      try {
        for (const [model, { resolve, reject }] of entry.models) {
          const where = this.findUnique(model as Record<string, unknown>, this.context);

          if (isThenable(where)) {
            where.then((settled) => {
              try {
                load(settled as {}).then(resolve as () => {}, reject);
              } catch (error) {
                reject(error);
              }
            }, reject);
          } else {
            load(where as {}).then(resolve as () => {}, reject);
          }
        }
      } catch (error) {
        rejectBatch(error);
      }
    });
    setTimeout(() => nextTick.resolve(), 0);
    this.tick = nextTick.promise;

    return promise.promise;
  }

  private async loadMany(
    delegate: PrismaDelegate,
    fields: readonly string[],
    { root, models }: StagedBatch,
  ) {
    const rows = new Map<string, Record<string, unknown>>();
    const waiting: { key: string; load: ResolvablePromise<Record<string, unknown> | null> }[] = [];

    for (const [model, load] of models) {
      const row = model as Record<string, unknown>;
      const missing = fields.find((field) => row[field] == null);

      // Prisma ignores an undefined filter, which would match rows other than this one.
      if (missing) {
        load.reject(
          new InternalError(`Unable to load ${this.modelName}: parent is missing ${missing}`),
        );
      } else {
        const key = rowKey(row, fields);
        rows.set(key, row);
        waiting.push({ key, load });
      }
    }

    if (waiting.length === 0) {
      return;
    }

    const parents = [...rows.values()];
    const results = await delegate.findMany({
      ...prismaAdapter.toQuery(root),
      where:
        fields.length === 1
          ? { [fields[0]]: { in: parents.map((row) => row[fields[0]]) } }
          : {
              OR: parents.map((row) =>
                Object.fromEntries(fields.map((field) => [field, { equals: row[field] }])),
              ),
            },
    });
    const loaded = new Map(results.map((row) => [rowKey(row, fields), row]));

    for (const { key, load } of waiting) {
      const row = loaded.get(key);

      if (row) {
        load.resolve(row);
      } else {
        load.reject(new InternalError(`Unable to load ${this.modelName}: no row matches ${key}`));
      }
    }
  }
}

/** The values of `fields`, equal for rows whose dates, bytes, decimals and scalars are equal. */
function rowKey(row: Record<string, unknown>, fields: readonly string[]) {
  return JSON.stringify(
    fields.map((field) => {
      const value = row[field];

      if (value instanceof Date) {
        return value.getTime();
      }

      // A Buffer's own `toString` decodes it, which can make different bytes equal.
      return value instanceof Uint8Array ? value.join() : String(value);
    }),
  );
}

/** Matches `ScopeAuthParentLoader` in @pothos/plugin-scope-auth, which this plugin can't import. */
type ScopeAuthParentLoader = (
  parent: unknown,
  context: object,
  info: GraphQLResolveInfo,
) => MaybePromise<unknown>;

/**
 * The parent scope-auth's checks see for a type: the row when it has every top-level key of the
 * type's selection, otherwise the row reloaded with it. `scalars` are the columns of include mode,
 * which loads every scalar.
 */
export function typeParentLoader(
  loaders: (context: object) => ModelLoader,
  fieldMap: FieldMap,
  selection: SelectionMap,
  scalars: readonly string[],
): ScopeAuthParentLoader {
  const root = prismaAdapter.createNode(fieldMap);
  prismaAdapter.mergeQuery(root, selection);
  const keys = [
    ...(root.columns ?? scalars),
    ...root.relations.keys(),
    ...(root.computed.size > 0 ? ['_count'] : []),
  ];
  // By root field path, which graphql makes for each root field of each execution, then row.
  const loads = new WeakMap<GraphQLResolveInfo['path'], WeakMap<object, Promise<object>>>();
  const reload = (row: Record<string, unknown>, context: object, info: GraphQLResolveInfo) => {
    let path = info.path;

    while (path.prev) {
      path = path.prev;
    }

    let rows = loads.get(path);

    if (!rows) {
      rows = new WeakMap();
      loads.set(path, rows);
    }

    let load = rows.get(row);

    if (!load) {
      load = new Promise<Record<string, unknown> | null>((resolve) => {
        resolve(loaders(context).stageQuery({ root }, row));
      })
        .then((loaded) => {
          // Loaded values win for the selection's keys. The row's other keys are kept.
          const merged = { ...row };

          for (const key of keys) {
            merged[key] = loaded![key];
          }

          return merged;
        })
        .catch((error: unknown) => {
          // Clients see only a generic message.
          throw new Error('Unexpected error.', { cause: error });
        });
      rows.set(row, load);
    }

    return load;
  };

  return (parent, context, info) => {
    const row = parent as Record<string, unknown>;

    for (let i = 0; i < keys.length; i += 1) {
      if (row[keys[i]] === undefined) {
        return reload(row, context, info);
      }
    }

    return row;
  };
}

function createResolvablePromise<T = unknown>(): ResolvablePromise<T> {
  let resolveFn!: (value: T) => void;
  let rejectFn!: (reason?: unknown) => void;
  const promise = new Promise<T>((resolve, reject) => {
    resolveFn = resolve;
    rejectFn = reject;
  });

  return { promise, resolve: resolveFn, reject: rejectFn };
}
