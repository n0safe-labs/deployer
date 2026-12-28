import { PgDialect } from 'drizzle-orm/pg-core'
import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'
import type { SQL } from 'drizzle-orm'

import { buildAttempts } from '@deployer/schema/global/runtime/build-attempt'

import {
    BUILD_ATTEMPT_TERMINAL_STATES,
    buildServerLabelOf,
    finishBuildAttempt,
    openBuildAttempt,
    recordBuildDetection,
} from './attempt-ledger'

import type { GlobalDatabase } from '@deployer/shared/core/modules/database/services/global-database.service'

const dialect = new PgDialect()

type FakePlan = {
    readonly selectRows?: readonly unknown[]
    readonly insertRows?: readonly unknown[]
    readonly updateRows?: readonly (readonly unknown[])[]
}

/**
 * A chainable stand-in for the Drizzle handle: it records the table of each
 * statement and the `set`/`where` values, and returns the rows the test plans.
 */
function fakeDb(plan: FakePlan) {
    const state = {
        tables: [] as unknown[],
        inserted: [] as unknown[],
        sets: [] as unknown[],
        wheres: [] as unknown[],
        updates: 0,
    }
    let mode: 'select' | 'insert' | 'update' = 'select'
    const chain = {
        select: () => {
            mode = 'select'
            return chain
        },
        from: (table: unknown) => {
            state.tables.push(table)
            return chain
        },
        where: (fragment: unknown) => {
            state.wheres.push(fragment)
            return chain
        },
        limit: () => Effect.succeed(plan.selectRows ?? []),
        insert: (table: unknown) => {
            mode = 'insert'
            state.tables.push(table)
            return chain
        },
        values: (next: unknown) => {
            state.inserted.push(next)
            return chain
        },
        onConflictDoNothing: () => chain,
        update: (table: unknown) => {
            mode = 'update'
            state.tables.push(table)
            return chain
        },
        set: (next: unknown) => {
            state.sets.push(next)
            return chain
        },
        returning: () => {
            if (mode === 'insert') {
                const row = (plan.insertRows ?? [])[0]
                return Effect.succeed(row === undefined ? [] : [row])
            }
            if (mode === 'update') {
                const row = (plan.updateRows ?? [])[state.updates]
                state.updates += 1
                return Effect.succeed(row === undefined ? [] : row)
            }
            return Effect.succeed([])
        },
    }
    return { db: chain as unknown as GlobalDatabase, state }
}

const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const ATTEMPT_ID = '22222222-2222-4222-8222-222222222222'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const DEPLOYMENT_ID = '44444444-4444-4444-8444-444444444444'

describe('attempt ledger', () => {
    it('opens a queued attempt and moves it to running with a start time', async () => {
        const startedAt = new Date('2026-12-13T10:00:00.000Z')
        const fake = fakeDb({
            selectRows: [
                {
                    projectId: PROJECT_ID,
                    builderConfig: { buildServerLabel: 'builder-eu' },
                },
            ],
            insertRows: [
                {
                    id: ATTEMPT_ID,
                    state: 'queued',
                    startedAt: null,
                },
            ],
            updateRows: [
                [
                    {
                        id: ATTEMPT_ID,
                        state: 'running',
                        startedAt,
                    },
                ],
            ],
        })

        const opened = await Effect.runPromise(
            openBuildAttempt(
                fake.db,
                {
                    deploymentId: DEPLOYMENT_ID,
                    serviceId: SERVICE_ID,
                    builderRequested: 'nixpacks',
                    sourceRef: 'abc123',
                },
                {
                    call: () =>
                        Effect.succeed({
                            services: [
                                {
                                    id: SERVICE_ID,
                                    projectId: PROJECT_ID,
                                    builderConfig: {
                                        buildServerLabel: 'builder-eu',
                                    },
                                },
                            ],
                        }),
                } as never
            )
        )

        expect(opened.attempt.id).toBe(ATTEMPT_ID)
        expect(opened.attempt.state).toBe('running')
        expect(opened.projectId).toBe(PROJECT_ID)
        expect(opened.buildServerLabel).toBe('builder-eu')
        expect(fake.state.tables[0]).toBe(buildAttempts)
        expect(fake.state.inserted[0]).toMatchObject({
            deploymentId: DEPLOYMENT_ID,
            serviceId: SERVICE_ID,
            projectId: PROJECT_ID,
            builder: 'nixpacks',
            builderRequested: 'nixpacks',
            state: 'queued',
            sourceRef: 'abc123',
        })
        expect(fake.state.sets[0]).toMatchObject({ state: 'running' })
        expect(fake.state.sets[0]).toHaveProperty('startedAt')
    })

    it('guards the terminal write to a non-terminal row and returns null when it refused', async () => {
        const fake = fakeDb({ updateRows: [[]] })
        const finished = await Effect.runPromise(
            finishBuildAttempt(fake.db, ATTEMPT_ID, {
                state: 'succeeded',
                image: 'deployer/web:1-dockerfile',
                imageDigest: 'sha256:abc',
                failure: null,
                startedAt: '2026-12-13T10:00:00.000Z',
                completedAt: new Date('2026-12-13T10:00:30.000Z'),
            })
        )

        expect(finished).toBeNull()
        const query = dialect.sqlToQuery(state0(fake.state.wheres))
        expect(query.sql).toMatch(/not in/i)
        expect(query.params[0]).toBe(ATTEMPT_ID)
        expect(query.params.slice(1)).toEqual([
            ...BUILD_ATTEMPT_TERMINAL_STATES,
        ])
        expect(fake.state.sets[0]).toMatchObject({
            state: 'succeeded',
            image: 'deployer/web:1-dockerfile',
            imageDigest: 'sha256:abc',
            durationMs: 30_000,
        })
    })

    it('records a terminal state exactly once even if the writer is called twice', async () => {
        const fake = fakeDb({
            updateRows: [[{ id: ATTEMPT_ID, state: 'failed' }], []],
        })
        const input = {
            state: 'failed' as const,
            image: null,
            imageDigest: null,
            failure: {
                stage: 'build' as const,
                exitCode: 17,
                reason: 'the tool exited with code 17',
                logTail: 'line',
            },
            startedAt: '2026-12-13T10:00:00.000Z',
        }
        const first = await Effect.runPromise(
            finishBuildAttempt(fake.db, ATTEMPT_ID, input)
        )
        const second = await Effect.runPromise(
            finishBuildAttempt(fake.db, ATTEMPT_ID, {
                ...input,
                state: 'succeeded',
            })
        )

        expect(first).not.toBeNull()
        expect(second).toBeNull()
        // Every write carried the guard; a second writer can never resurrect it.
        expect(fake.state.wheres).toHaveLength(2)
        for (const where of fake.state.wheres) {
            expect(dialect.sqlToQuery(where as SQL).sql).toMatch(/not in/i)
        }
    })

    it('guards detection writes too, so a late detection cannot rewrite a finished attempt', async () => {
        const fake = fakeDb({ updateRows: [[]] })
        const recorded = await Effect.runPromise(
            recordBuildDetection(fake.db, ATTEMPT_ID, {
                builder: 'dockerfile',
                builderRequested: null,
                builderReason: 'Dockerfile at the root',
            })
        )

        expect(recorded).toBeNull()
        expect(dialect.sqlToQuery(state0(fake.state.wheres)).sql).toMatch(
            /not in/i
        )
        expect(
            dialect.sqlToQuery(state0(fake.state.wheres)).params.slice(1)
        ).toEqual([...BUILD_ATTEMPT_TERMINAL_STATES])
    })

    it('reads the build-server label from every supported spelling', () => {
        expect(buildServerLabelOf({ buildServerLabel: ' eu ' })).toBe('eu')
        expect(buildServerLabelOf({ buildServer: 'builder-a' })).toBe(
            'builder-a'
        )
        expect(
            buildServerLabelOf({ buildServer: { label: 'builder-b' } })
        ).toBe('builder-b')
        expect(buildServerLabelOf({ buildServer: { name: 'builder-c' } })).toBe(
            'builder-c'
        )
        expect(buildServerLabelOf({})).toBeNull()
        expect(buildServerLabelOf(null)).toBeNull()
    })
})

function state0(values: readonly unknown[]): SQL {
    const first = values[0]
    if (first === undefined) throw new Error('no WHERE fragment was recorded')
    return first as SQL
}
