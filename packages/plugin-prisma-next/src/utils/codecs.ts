import { resolveStorageTable } from '@prisma/orm-family-sql/contract/resolve-storage-table';
import { type Codec, readContractValue } from '@prisma/orm-framework/components/codec';
import { canonicalStringify } from '@prisma/orm-framework/utils/canonical-stringify';
import type { AnyContract } from '../types/models.js';
import type { PrismaExecutionContext } from '../types/plugin-options.js';
import { fieldStorage } from './contract.js';

/** A column codec. Cursors, node IDs and loader keys hold values in its stored JSON form. */
interface ColumnCodec {
  encode(value: unknown): unknown;
  decode(stored: unknown): unknown;
  /** Equal for values the column's data type holds equal, such as the decimals 0.5 and 0.50. */
  key(value: unknown): string;
  /** Whether the column reads as a `Date`, which keeps milliseconds, and may hold a finer time. */
  readonly truncatesTime: boolean;
}

type CodecContext = Pick<PrismaExecutionContext<AnyContract>, 'contractCodecs'>;

export type FieldCodecs = (field: string) => ColumnCodec;

const rawCodec: ColumnCodec = {
  encode: (value) => value,
  decode: (stored) => stored,
  key: (value) => canonicalStringify(value),
  truncatesTime: false,
};

/** Codecs don't say what type they read as, but one that reads as a `Date` also writes one. */
function readsDates(encode: ColumnCodec['encode'], decode: ColumnCodec['decode']) {
  try {
    return decode(encode(new Date())) instanceof Date;
  } catch {
    return false;
  }
}

/** A registry may map no codec to a column, which then gets `rawCodec`. */
export function getColumnCodec(
  contract: AnyContract,
  context: CodecContext,
  modelKey: string,
  field: string,
): ColumnCodec {
  const storage = fieldStorage(contract, modelKey, field);
  if (!storage) {
    return rawCodec;
  }
  const { namespaceId, column } = storage;
  const codec = context.contractCodecs.forColumn(namespaceId, storage.table, column) as
    | Codec
    | undefined;
  if (!codec) {
    return rawCodec;
  }
  const table = resolveStorageTable(contract.storage, storage.table, namespaceId)?.table;
  const typeParams = (
    table?.columns[column] as { typeParams?: { readonly precision?: number } } | undefined
  )?.typeParams;
  const encode = (value: unknown) => codec.dataType.toContract(codec.toDataTypeValue(value));
  const decode = (stored: unknown) => readContractValue(codec, stored as never, typeParams);
  return {
    encode,
    decode,
    key: (value) => {
      const stored = encode(value);
      return codec.dataType.equalityKey?.(stored) ?? canonicalStringify(stored);
    },
    get truncatesTime() {
      const { precision = Number.POSITIVE_INFINITY } = typeParams ?? {};
      return !!codec.dataType.paramKeys?.precision && precision > 3 && readsDates(encode, decode);
    },
  };
}
