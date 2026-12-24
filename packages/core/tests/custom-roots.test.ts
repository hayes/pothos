import { EventEmitter, on } from 'node:events';
import { execute, lexicographicSortSchema, printSchema, subscribe } from 'graphql';
import gql from 'graphql-tag';
import { vi } from 'vitest';
import SchemaBuilder, { mapAsyncIterator } from '../src';
import { schema } from './examples/custom-root-names';

describe('custom-root-names example', () => {
  it('generates expected schema', () => {
    expect(printSchema(lexicographicSortSchema(schema))).toMatchInlineSnapshot(`
      "schema {
        query: CustomQuery
        mutation: CustomMutation
        subscription: CustomSubscription
      }

      type CustomMutation {
        hello: String
      }

      type CustomQuery {
        hello: String
        mutation: Mutation
        query: Query
        subscription: Subscription
      }

      type CustomSubscription {
        hello: Int
      }

      type Mutation {
        id: ID
      }

      type Query {
        id: ID
      }

      type Subscription {
        id: ID
      }"
    `);
  });

  it('executes queries', async () => {
    const result = await execute({
      schema,
      document: gql`
      query {
        hello
        query {
            id
          }
          subscription {
            id
          }
          mutation {
            id
          }
        __typename
      }
    `,
    });

    expect(result.data).toMatchInlineSnapshot(`
      {
        "__typename": "CustomQuery",
        "hello": "world",
        "mutation": {
          "id": "123",
        },
        "query": {
          "id": "123",
        },
        "subscription": {
          "id": "123",
        },
      }
    `);
  });

  it('executes mutations', async () => {
    const result = await execute({
      schema,
      document: gql`
        mutation {
          hello
          __typename
        }
      `,
    });

    expect(result.data).toMatchInlineSnapshot(`
      {
        "__typename": "CustomMutation",
        "hello": "world",
      }
    `);
  });

  it('executes subscriptions', async () => {
    const result = await subscribe({
      schema,
      document: gql`
        subscription {
          hello
          __typename
        }
      `,
    });

    const results = [];
    for await (const value of result as AsyncIterable<{ data: { hello: number } }>) {
      results.push(value);
    }

    expect(results).toMatchInlineSnapshot(`
      [
        {
          "data": {
            "__typename": "CustomSubscription",
            "hello": 0,
          },
        },
        {
          "data": {
            "__typename": "CustomSubscription",
            "hello": 1,
          },
        },
        {
          "data": {
            "__typename": "CustomSubscription",
            "hello": 2,
          },
        },
      ]
    `);
  });

  it('cleans up only the cancelled subscription while it is waiting for an event', async () => {
    const events = new EventEmitter();
    const activeSubscriptions = new Set<symbol>();
    const removeSubscription = vi.spyOn(activeSubscriptions, 'delete');
    const builder = new SchemaBuilder({});

    builder.queryType({
      fields: (t) => ({ count: t.int({ resolve: () => 0 }) }),
    });
    builder.subscriptionType({ name: 'CustomSubscription' });
    builder.subscriptionField('incrementedCount', (t) =>
      t.int({
        subscribe: () => {
          const source = on(events, 'count');
          const subscriptionId = Symbol();
          activeSubscriptions.add(subscriptionId);

          return mapAsyncIterator(
            source,
            ([count]: number[]) => count,
            undefined,
            () => {
              activeSubscriptions.delete(subscriptionId);
            },
          );
        },
        resolve: (count) => count,
      }),
    );

    const subscriptionSchema = builder.toSchema();
    const document = gql`
      subscription {
        incrementedCount
      }
    `;
    const first = await subscribe({ schema: subscriptionSchema, document });
    const second = await subscribe({ schema: subscriptionSchema, document });
    if (!(Symbol.asyncIterator in first) || !(Symbol.asyncIterator in second)) {
      throw new Error('Expected two subscription iterators');
    }

    const [firstId, secondId] = activeSubscriptions;
    expect(activeSubscriptions.size).toBe(2);
    expect(events.listenerCount('count')).toBe(2);

    const firstIterator = first[Symbol.asyncIterator]();
    const secondIterator = second[Symbol.asyncIterator]();
    try {
      const pending = firstIterator.next();
      await expect(firstIterator.return!(undefined)).resolves.toMatchObject({ done: true });
      await expect(pending).resolves.toMatchObject({ done: true });

      expect(activeSubscriptions.has(firstId)).toBe(false);
      expect(activeSubscriptions.has(secondId)).toBe(true);
      expect(events.listenerCount('count')).toBe(1);
      await firstIterator.return!(undefined);
      expect(removeSubscription).toHaveBeenCalledExactlyOnceWith(firstId);

      const next = secondIterator.next();
      events.emit('count', 1);
      await expect(next).resolves.toEqual({
        done: false,
        value: { data: { incrementedCount: 1 } },
      });
    } finally {
      await firstIterator.return!(undefined);
      await secondIterator.return!(undefined);
    }

    expect(activeSubscriptions.size).toBe(0);
    expect(events.listenerCount('count')).toBe(0);
  });
});
