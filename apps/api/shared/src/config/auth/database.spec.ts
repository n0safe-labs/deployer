import { Effect, Effectable } from 'effect'
import { describe, expect, it } from 'vitest'

import { awaitableAuthDatabase } from './database'

import type { GlobalDatabase } from '../../core/modules/database/global/global-database/global-database.service'

/** A minimal Effect-backed query builder shaped like Drizzle's Effect builders. */
class TestQuery {
    constructor(
        readonly calls: string[],
        readonly effect: Effect.Effect<unknown, unknown>
    ) {}

    from(table: string): this {
        this.calls.push(`from:${table}`)
        return this
    }

    where(clause: string): this {
        this.calls.push(`where:${clause}`)
        return this
    }

    limit(count: number): this {
        this.calls.push(`limit:${String(count)}`)
        return this
    }

    values(values: unknown): this {
        this.calls.push(`values:${JSON.stringify(values)}`)
        return this
    }

    returning(): this {
        this.calls.push('returning')
        return this
    }
}

Object.assign(
    TestQuery.prototype,
    Effectable.Prototype<Effect.Effect<unknown, unknown>>({
        label: 'TestQuery',
        evaluate() {
            return (this as unknown as TestQuery).effect
        },
    })
)

const fakeDatabase = (database: object): GlobalDatabase =>
    database as unknown as GlobalDatabase

describe('awaitableAuthDatabase', () => {
    it('chains builders and awaits rows through the Effect handle', async () => {
        const calls: string[] = []
        const facade = awaitableAuthDatabase(
            fakeDatabase({
                select() {
                    return {
                        from(table: string) {
                            const query = new TestQuery(
                                calls,
                                Effect.sync(() => {
                                    calls.push(`execute:${table}`)
                                    return [{ id: 'row-1' }]
                                })
                            )
                            return query.from(table)
                        },
                    }
                },
            })
        ) as unknown as {
            select(fields: unknown): {
                from(table: string): {
                    where(clause: string): {
                        limit(count: number): PromiseLike<unknown> & {
                            readonly catch: (
                                onRejected: (reason: unknown) => unknown
                            ) => Promise<unknown>
                            readonly finally: (
                                onFinally: () => void
                            ) => Promise<unknown>
                        }
                    }
                }
            }
        }

        const builder = facade
            .select({ id: 'id' })
            .from('users')
            .where('active = true')
            .limit(1)
        expect(typeof builder.then).toBe('function')
        expect(typeof builder.catch).toBe('function')
        expect(typeof builder.finally).toBe('function')

        const rows = await builder
        expect(rows).toEqual([{ id: 'row-1' }])
        expect(calls).toEqual([
            'from:users',
            'where:active = true',
            'limit:1',
            'execute:users',
        ])

        let finalized = false
        await facade
            .select({ id: 'id' })
            .from('audit')
            .where('id = 1')
            .limit(1)
            .finally(() => {
                finalized = true
            })
        expect(finalized).toBe(true)
    })

    it('rejects with the original failure through catch', async () => {
        const failure = new Error('step-up write failed')
        const calls: string[] = []
        const facade = awaitableAuthDatabase(
            fakeDatabase({
                insert() {
                    return {
                        values(values: unknown) {
                            return new TestQuery(calls, Effect.fail(failure)).values(
                                values
                            )
                        },
                    }
                },
            })
        ) as unknown as {
            insert(table: string): {
                values(values: unknown): {
                    catch(
                        onRejected: (error: unknown) => unknown
                    ): Promise<unknown>
                    then(
                        onFulfilled?: (value: unknown) => unknown,
                        onRejected?: (error: unknown) => unknown
                    ): Promise<unknown>
                }
            }
        }

        const caught: unknown[] = []
        const recovered = await facade
            .insert('step_up_events')
            .values({ sessionId: 'session-1' })
            .catch((error: unknown) => {
                caught.push(error)
                return 'recovered'
            })
        expect(caught).toEqual([failure])
        expect(caught[0]).toBe(failure)
        expect(recovered).toBe('recovered')
        expect(calls).toEqual(['values:{"sessionId":"session-1"}'])

        await expect(
            facade.insert('step_up_events').values({ sessionId: 'session-2' })
        ).rejects.toBe(failure)
    })

    it('keeps root then undefined and passes plain values through unwrapped', () => {
        const schema = { table: 'auth' }
        const client = { driver: 'pg' }
        const raw = {
            query: {},
            _: { schema },
            $client: client,
            table: schema,
        }
        const facade = awaitableAuthDatabase(
            fakeDatabase(raw)
        ) as unknown as {
            readonly then?: unknown
            readonly _: { readonly schema: unknown }
            readonly $client: unknown
            readonly table: unknown
            transaction(callback: unknown): unknown
        }

        expect(facade.then).toBeUndefined()
        expect(facade._).toBe(raw._)
        expect(facade.$client).toBe(client)
        expect(facade.table).toBe(schema)
        expect(() => facade.transaction(() => Promise.resolve())).toThrow(
            /transaction callbacks are unsupported/
        )
    })

    it('wraps relational query builders so findFirst and findMany await', async () => {
        const calls: string[] = []
        const facade = awaitableAuthDatabase(
            fakeDatabase({
                query: {
                    then: () => {
                        throw new Error('query root must not be thenable')
                    },
                    user: {
                        findFirst(config: unknown) {
                            calls.push(`findFirst:${JSON.stringify(config)}`)
                            return new TestQuery(
                                calls,
                                Effect.succeed({ id: 'user-1' })
                            )
                        },
                        findMany(config: unknown) {
                            calls.push(`findMany:${JSON.stringify(config)}`)
                            return new TestQuery(
                                calls,
                                Effect.succeed([{ id: 'user-1' }, { id: 'user-2' }])
                            )
                        },
                    },
                },
            })
        ) as unknown as {
            readonly query: {
                readonly then?: unknown
                readonly user: {
                    findFirst(config: unknown): PromiseLike<unknown>
                    findMany(config: unknown): PromiseLike<unknown>
                }
            }
        }

        expect(facade.query.then).toBeUndefined()
        await expect(facade.query.user.findFirst({ where: { id: 'user-1' } })).resolves.toEqual({
            id: 'user-1',
        })
        await expect(facade.query.user.findMany({ limit: 2 })).resolves.toEqual([
            { id: 'user-1' },
            { id: 'user-2' },
        ])
        expect(calls).toEqual([
            'findFirst:{"where":{"id":"user-1"}}',
            'findMany:{"limit":2}',
        ])
    })
})
