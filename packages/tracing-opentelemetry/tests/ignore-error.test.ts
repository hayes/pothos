import {
  BasicTracerProvider,
  InMemorySpanExporter,
  SimpleSpanProcessor,
} from '@opentelemetry/sdk-trace-base';
import {
  execute,
  type GraphQLFieldResolver,
  GraphQLObjectType,
  GraphQLSchema,
  GraphQLString,
  parse,
} from 'graphql';
import { vi } from 'vitest';
import { createOpenTelemetryWrapper } from '../src';

class ExpectedError extends Error {}

type IgnoreError = boolean | ((error: unknown) => boolean);

const ignoreExpected = (error: unknown) => error instanceof ExpectedError;

async function runFields(
  wrap: (resolver: GraphQLFieldResolver<unknown, object>) => GraphQLFieldResolver<unknown, object>,
  errors: (Error | null)[],
  isAsync = false,
) {
  const schema = new GraphQLSchema({
    query: new GraphQLObjectType({
      name: 'Query',
      fields: Object.fromEntries(
        errors.map((error, i) => [
          `field${i}`,
          {
            type: GraphQLString,
            resolve: wrap(() => {
              if (isAsync) {
                return error ? Promise.reject(error) : Promise.resolve('ok');
              }
              if (error) {
                throw error;
              }
              return 'ok';
            }),
          },
        ]),
      ),
    }),
  });

  const result = await execute({
    schema,
    document: parse(`{ ${errors.map((_, i) => `field${i}`).join(' ')} }`),
    contextValue: {},
  });

  // Ignored errors are still returned to the client
  expect(result.errors?.map((error) => error.message) ?? []).toEqual(
    errors.flatMap((error) => (error ? [error.message] : [])),
  );
}

async function recordedErrors({
  ignoreError,
  fieldIgnoreError,
  isAsync,
  errors = [new ExpectedError('expected'), new Error('unexpected')],
}: {
  ignoreError?: IgnoreError;
  fieldIgnoreError?: IgnoreError;
  isAsync?: boolean;
  errors?: (Error | null)[];
}) {
  const exporter = new InMemorySpanExporter();
  const provider = new BasicTracerProvider({
    spanProcessors: [new SimpleSpanProcessor(exporter)],
  });
  const createSpan = createOpenTelemetryWrapper(provider.getTracer('test'), { ignoreError });

  await runFields(
    (resolver) => createSpan(resolver, true, { ignoreError: fieldIgnoreError }),
    errors,
    isAsync,
  );

  const spans = exporter.getFinishedSpans();
  expect(spans).toHaveLength(errors.length);

  return spans.flatMap((span) =>
    span.events.map((event) => event.attributes?.['exception.message']),
  );
}

describe('ignoreError', () => {
  it.each([
    ['sync', false],
    ['async', true],
  ])('records errors the function returns false for (%s)', async (_, isAsync) => {
    expect(await recordedErrors({ ignoreError: ignoreExpected, isAsync })).toEqual(['unexpected']);
  });

  it('supports booleans', async () => {
    expect(await recordedErrors({ ignoreError: true })).toEqual([]);
    expect(await recordedErrors({ ignoreError: false })).toEqual(['expected', 'unexpected']);
    expect(await recordedErrors({})).toEqual(['expected', 'unexpected']);
  });

  it('prefers the value passed for a field', async () => {
    expect(await recordedErrors({ ignoreError: true, fieldIgnoreError: ignoreExpected })).toEqual([
      'unexpected',
    ]);
    expect(await recordedErrors({ ignoreError: ignoreExpected, fieldIgnoreError: false })).toEqual([
      'expected',
      'unexpected',
    ]);
  });

  it('does not call the function when the resolver succeeds', async () => {
    const ignoreError = vi.fn(() => true);

    expect(await recordedErrors({ ignoreError, errors: [null] })).toEqual([]);
    expect(ignoreError).not.toHaveBeenCalled();
  });
});
