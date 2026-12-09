import { Effect, Stream } from 'effect'
import { of } from 'rxjs'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DatabasesClientsPort } from '../databases.ports'

import { DatabasesService } from './databases.service'

const DATABASE_ID = '11111111-1111-4111-8111-111111111111'

function makeService(runtime: Record<string, unknown>) {
    // The reveal now asks identity for a critical step-up first; every other
    // screen method talks to runtime. Keep the fake shaped per service.
    const effectFor = vi.fn((name: string) =>
        name === 'identity'
            ? { status: () => Effect.succeed({ critical: true }) }
            : runtime
    )
    const service = provideTo(new DatabasesService.live(), (effect) =>
        effect.pipe(
            Effect.provideService(DatabasesClientsPort, {
                effectFor,
            } as never)
        )
    )
    return { service, effectFor, runtime }
}

describe('the managed-database forwarding surface', () => {
    it('forwards the list input and returns the runtime page unchanged', async () => {
        const page = {
            items: [],
            total: 0,
            page: 1,
            limit: 20,
        }
        const list = vi.fn(() => Effect.succeed(page))
        const { service, effectFor } = makeService({ list })

        const input = {
            query: {
                filter: {
                    projectId: {
                        operator: 'eq' as const,
                        value: '22222222-2222-4222-8222-222222222222',
                    },
                },
                limit: 20,
                offset: 0,
            },
        }
        const result = await Effect.runPromise(service.list(input))

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(list).toHaveBeenCalledWith(input)
        expect(result).toBe(page)
    })

    it('forwards the one-time connection string unchanged and never reshapes it', async () => {
        const reveal = {
            url: 'postgres://app:secret@db:5432/app',
            host: 'db',
            port: 5432,
            database: 'app',
            username: 'app',
            password: 'secret',
            publicPort: null,
        }
        const connectionString = vi.fn(() => Effect.succeed(reveal))
        const { service } = makeService({ connectionString })

        // The action route is path-only: an empty body is dropped by the builder.
        const result = await Effect.runPromise(
            service.connectionString({
                params: { id: DATABASE_ID },
            })
        )

        expect(connectionString).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(result).toBe(reveal)
        expect(result.url).toContain('secret')
    })

    it('passes a create body, a lifecycle action and a PITR restore through verbatim', async () => {
        const created = { id: DATABASE_ID }
        const running = { id: DATABASE_ID, status: 'running' }
        const restored = { databaseId: DATABASE_ID, message: 'restored' }
        const runtime = {
            create: vi.fn(() => Effect.succeed(created)),
            start: vi.fn(() => Effect.succeed(running)),
            pitrRestore: vi.fn(() => Effect.succeed(restored)),
        }
        const { service } = makeService(runtime)

        const body = {
            projectId: '22222222-2222-4222-8222-222222222222',
            name: 'app-db',
            engine: 'postgres' as const,
        }
        await expect(Effect.runPromise(service.create(body))).resolves.toBe(
            created
        )
        // Same path-only action shape as `connectionString`.
        await expect(
            Effect.runPromise(
                service.start({
                    params: { id: DATABASE_ID },
                })
            )
        ).resolves.toBe(running)

        const restore = {
            targetTime: new Date('2026-12-07T10:00:00.000Z'),
            confirm: true,
        }
        await expect(
            Effect.runPromise(
                service.pitrRestore({
                    params: { id: DATABASE_ID },
                    body: restore,
                })
            )
        ).resolves.toBe(restored)

        expect(runtime.create).toHaveBeenCalledWith(body)
        expect(runtime.start).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
        })
        expect(runtime.pitrRestore).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body: restore,
        })
    })

    it('forwards the import, its history and the connection helper unchanged', async () => {
        const execution = {
            id: DATABASE_ID,
            databaseId: DATABASE_ID,
            engine: 'postgres' as const,
            filename: 'orders.sql',
            sizeBytes: 128,
            mode: 'append' as const,
            status: 'succeeded' as const,
            startedAt: new Date('2026-12-08T12:00:00.000Z'),
            finishedAt: new Date('2026-12-08T12:00:01.000Z'),
            error: null,
        }
        const history = { data: [execution] }
        const helper = {
            engine: 'postgres' as const,
            host: 'db',
            port: 5432,
            database: 'app',
            username: 'app',
            publicPort: null,
            urlTemplate: 'postgresql://app:<password>@db:5432/app',
            envSnippet:
                "DATABASE_URL='postgresql://app:<password>@db:5432/app'",
            commands: [
                {
                    id: 'psql',
                    label: 'psql',
                    command: 'psql "$DATABASE_URL"',
                },
            ],
            note: 'Replace <password>.',
        }
        const runtime = {
            importDump: vi.fn(() => Effect.succeed(execution)),
            importExecutionList: vi.fn(() => Effect.succeed(history)),
            connectionHelper: vi.fn(() => Effect.succeed(helper)),
        }
        const { service, effectFor } = makeService(runtime)

        const body = {
            filename: 'orders.sql',
            content: 'Q1JFQVRFIFRBQkxF',
            replace: false,
            confirm: false,
        }
        await expect(
            Effect.runPromise(
                service.importDump({
                    params: { id: DATABASE_ID },
                    body,
                })
            )
        ).resolves.toBe(execution)
        await expect(
            Effect.runPromise(
                service.importExecutionList({
                    params: { id: DATABASE_ID },
                    query: { limit: 20 },
                })
            )
        ).resolves.toBe(history)
        await expect(
            Effect.runPromise(
                service.connectionHelper({
                    params: { id: DATABASE_ID },
                })
            )
        ).resolves.toBe(helper)

        expect(effectFor).toHaveBeenCalledWith('runtime', expect.anything())
        expect(runtime.importDump).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            body,
        })
        expect(runtime.importExecutionList).toHaveBeenCalledWith({
            params: { id: DATABASE_ID },
            query: { limit: 20 },
        })
        expect(JSON.stringify(helper)).not.toMatch(/"password"\s*:/)
    })

    it('forwards the accepted import as a stream until the runtime ends it', async () => {
        const execution = {
            id: '22222222-2222-4222-8222-222222222222',
            databaseId: DATABASE_ID,
            engine: 'postgres' as const,
            filename: 'orders.sql',
            sizeBytes: 128,
            mode: 'append' as const,
            status: 'succeeded' as const,
            startedAt: new Date('2026-12-08T12:00:00.000Z'),
            finishedAt: new Date('2026-12-08T12:00:01.000Z'),
            error: null,
        }
        const importExecutionStream = vi.fn(() => Effect.succeed(of(execution)))
        const { service } = makeService({ importExecutionStream })

        const rows = await Effect.runPromise(
            Effect.gen(function* () {
                const stream = yield* service.importExecutionStream({
                    params: {
                        id: DATABASE_ID,
                        executionId: execution.id,
                    },
                })
                return yield* Stream.runCollect(stream)
            })
        )

        expect([...rows]).toEqual([execution])
        expect(importExecutionStream).toHaveBeenCalledWith({
            params: { id: DATABASE_ID, executionId: execution.id },
        })
    })

    it('forwards backup scheduling and execution reads unchanged', async () => {
        const schedules = { data: [] }
        const executions = { data: [] }
        const runtime = {
            backupScheduleList: vi.fn(() => Effect.succeed(schedules)),
            backupExecutionList: vi.fn(() => Effect.succeed(executions)),
        }
        const { service } = makeService(runtime)

        await expect(
            Effect.runPromise(
                service.backupScheduleList({
                    query: { databaseId: DATABASE_ID },
                })
            )
        ).resolves.toBe(schedules)
        await expect(
            Effect.runPromise(
                service.backupExecutionList({
                    query: { databaseId: DATABASE_ID, limit: 50 },
                })
            )
        ).resolves.toBe(executions)

        expect(runtime.backupScheduleList).toHaveBeenCalledWith({
            query: { databaseId: DATABASE_ID },
        })
        expect(runtime.backupExecutionList).toHaveBeenCalledWith({
            query: { databaseId: DATABASE_ID, limit: 50 },
        })
    })
})
