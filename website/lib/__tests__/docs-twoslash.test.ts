import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { inspectSnippet } from '../docs-twoslash';
import { extractCodeRegion } from '../remark-multi-region';

const gettingStarted = readFileSync(
  new URL('../../playground-examples/foundations-getting-started/schema.ts', import.meta.url),
  'utf8',
);

const prismaPost = extractCodeRegion(
  readFileSync(
    new URL('../../playground-examples/plugin-prisma-next/types/post.ts', import.meta.url),
    'utf8',
  ),
  'post',
);

it('emits span decorations with a single focusable query target and opt-in schema', () => {
  const withSchema = inspectSnippet(gettingStarted, 'foundations-getting-started', {
    typeQuery: 'name ??',
    includeSchema: true,
  });
  expect(withSchema.decorations.length).toBeGreaterThan(0);
  expect(withSchema.decorations.every((item) => item.tagName === 'span')).toBe(true);
  expect(withSchema.decorations.filter((item) => item.properties?.tabIndex === 0)).toHaveLength(1);
  expect(withSchema.query).toContain('name: string | null | undefined');
  expect(withSchema.sdl).toBe('type Query {\n  hello(name: String): String\n}');

  const withoutSchema = inspectSnippet(gettingStarted, 'foundations-getting-started');
  expect(withoutSchema.sdl).toBeUndefined();
});

it('typechecks prisma-next examples with shared compiler paths and contract.json', () => {
  const result = inspectSnippet(prismaPost, 'plugin-prisma-next');
  expect(result.decorations.length).toBeGreaterThan(0);
  expect(result.hints.some((hint) => hint.info.includes('MissingPrismaContract'))).toBe(false);
  expect(result.hints.some((hint) => hint.info.includes('ModelBrand<"Post">'))).toBe(true);
  expect(
    result.hints.some(
      (hint) => hint.info.includes('title: FieldRef') && hint.info.includes('string | null'),
    ),
  ).toBe(true);
});

it('omits schema for unmatched excerpts and throws on missing typeQuery', () => {
  const unmatched = inspectSnippet('const unrelated = 1;', 'foundations-getting-started', {
    includeSchema: true,
  });
  expect(unmatched.decorations).toEqual([]);
  expect(unmatched.sdl).toBeUndefined();

  expect(() =>
    inspectSnippet(gettingStarted, 'foundations-getting-started', { typeQuery: 'doesNotExist' }),
  ).toThrow(/typeQuery "doesNotExist" not found/);
});
