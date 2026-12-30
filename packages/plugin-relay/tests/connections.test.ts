import {
  offsetToCursor,
  resolveArrayConnection,
  resolveCursorConnection,
  resolveOffsetConnection,
} from '../src';

describe('resolveArrayConnection', () => {
  it('caps backward pages from the end of the requested window', () => {
    const result = resolveArrayConnection({ args: { last: 3 }, maxSize: 2 }, [0, 1, 2, 3, 4]);

    expect(result.edges.map((edge) => edge?.node)).toEqual([3, 4]);
  });

  it('returns an empty page when a stale after cursor is past the end of the array', () => {
    const result = resolveArrayConnection({ args: { after: offsetToCursor(4), first: 2 } }, [0, 1]);

    expect(result.edges).toEqual([]);
    expect(result.pageInfo.hasNextPage).toBe(false);
  });

  it('returns the rows that exist when a stale before cursor is past the end of the array', () => {
    const result = resolveArrayConnection(
      { args: { before: offsetToCursor(6), last: 4 }, maxSize: 2 },
      [0, 1, 2, 3],
    );

    expect(result.edges.map((edge) => edge?.node)).toEqual([2, 3]);
  });

  it('caps a backward page against the array when a stale before cursor is past the end', () => {
    const result = resolveArrayConnection(
      { args: { before: offsetToCursor(3), last: 2 }, maxSize: 1 },
      [0, 1],
    );

    expect(result.edges.map((edge) => edge?.node)).toEqual([1]);
  });

  it('rejects offset cursors that do not hold a valid offset', () => {
    const cursor = (payload: string) =>
      Buffer.from(`OffsetConnection:${payload}`).toString('base64');

    for (const payload of ['abc', '12abc', '1.5', '-5', '', ' 1', '0x10']) {
      expect(() =>
        resolveArrayConnection({ args: { after: cursor(payload), first: 2 } }, [0, 1, 2]),
      ).toThrow('Invalid offset cursor');
      expect(() =>
        resolveArrayConnection({ args: { before: cursor(payload), last: 2 } }, [0, 1, 2]),
      ).toThrow('Invalid offset cursor');
    }
  });

  it('accepts the end cursor of an empty page', () => {
    const empty = resolveArrayConnection({ args: { first: 2 } }, []);

    expect(empty.edges).toEqual([]);
    const result = resolveArrayConnection(
      { args: { after: empty.pageInfo.endCursor, first: 2 } },
      [0, 1, 2],
    );
    expect(result.edges.map((edge) => edge?.node)).toEqual([0, 1]);
  });

  it('still honours a before cursor that is inside the array', () => {
    const result = resolveArrayConnection(
      { args: { before: offsetToCursor(3), last: 2 } },
      [0, 1, 2, 3, 4],
    );

    expect(result.edges.map((edge) => edge?.node)).toEqual([1, 2]);
  });
});

describe('resolveOffsetConnection', () => {
  it('returns the rows that exist when a stale before cursor is past totalCount', async () => {
    const rows = [0, 1, 2, 3];

    const result = await resolveOffsetConnection(
      { args: { before: offsetToCursor(6), last: 4 }, maxSize: 2, totalCount: rows.length },
      ({ offset, limit }) => rows.slice(offset, offset + limit),
    );

    expect(result.edges.map((edge) => edge?.node)).toEqual([2, 3]);
  });

  it('never requests a negative limit when a stale after cursor is past totalCount', async () => {
    let requested: { offset: number; limit: number } | undefined;

    const result = await resolveOffsetConnection(
      { args: { after: offsetToCursor(4), first: 2 }, totalCount: 2 },
      (params) => {
        requested = params;

        return [];
      },
    );

    expect(requested?.limit).toBeGreaterThanOrEqual(0);
    expect(result.edges).toEqual([]);
    expect(result.pageInfo.hasNextPage).toBe(false);
  });

  it('returns null when the resolver returns null', async () => {
    const result = await resolveOffsetConnection(
      { args: { first: 1 } },
      (): { id: string }[] | null => null,
    );

    expect(result).toBeNull();
    expect(() => result!.edges).toThrow(TypeError);
  });
});

describe('resolveCursorConnection', () => {
  it('infers the node type from a readonly array of rows', async () => {
    const rows: readonly { id: string }[] = [{ id: '1' }, { id: '2' }];

    const result = await resolveCursorConnection(
      { args: { first: 1 }, toCursor: (row) => row.id },
      () => rows,
    );

    expect(result.edges.map((edge) => edge?.node.id)).toEqual(['1']);
  });

  it('returns null when the resolver returns null', async () => {
    const result = await resolveCursorConnection(
      { args: { first: 1 }, toCursor: (row) => row.id },
      (): { id: string }[] | null => null,
    );

    expect(result).toBeNull();
    expect(() => result!.edges).toThrow(TypeError);
  });
});
