import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import type {
    ConnectorsCreate,
    ConnectorsUpdate,
} from '@deployer/bff-contracts/modules/connectors/connectors'
import {
    DatabasePort,
    StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ConnectorDriverPort,
    ConnectorRepository,
    type ConnectorConnection,
    type ConnectorCredentialRecord,
    type ConnectorDriverQueryResult,
    type ConnectorDriverShape,
    type ConnectorDriverTestResult,
    type ConnectorListRecordInput,
    type ConnectorPatch,
    type ConnectorQueryRecord,
    type ConnectorRecord,
    type ConnectorRepositoryShape,
    type ConnectorTestResultPatch,
    type NewConnectorInput,
    type NewConnectorQueryInput,
} from '../connectors.port'

import { ConnectorsService, toConnectorView } from './connectors.service'

const ORG_A = 'org-a'
const ORG_B = 'org-b'
const CONNECTOR_ID_A = '11111111-1111-4111-8111-111111111111'
const CONNECTOR_ID_B = '22222222-2222-4222-8222-222222222222'
const HISTORY_ID = '33333333-3333-4333-8333-333333333333'

type StoredConnector = ConnectorRecord & { password: string | null }

const createInput = (
    overrides: Partial<ConnectorsCreate> = {}
): ConnectorsCreate => ({
    name: 'Reporting',
    dialect: 'postgres',
    host: 'db.internal',
    port: 5432,
    database: 'analytics',
    username: 'reader',
    password: 'top-secret',
    sslMode: 'prefer',
    options: {},
    ...overrides,
})

function publicRecord(row: StoredConnector): ConnectorRecord {
    const { password: _password, ...rest } = row
    return { ...rest, hasSecret: row.password !== null }
}

function makeWorld() {
    const connectors = new Map<string, StoredConnector>()
    const history: ConnectorQueryRecord[] = []
    let connectorSeq = 0
    let historySeq = 0
    const calls = {
        inserts: [] as NewConnectorInput[],
        updates: [] as {
            id: string
            organizationId: string
            expectedRowVersion: number
            patch: ConnectorPatch
        }[],
        testResults: [] as ConnectorTestResultPatch[],
        historyInserts: [] as NewConnectorQueryInput[],
        credentialReads: 0,
        driverTests: [] as {
            connection: ConnectorConnection
            timeoutMs: number
        }[],
        driverQueries: [] as {
            connection: ConnectorConnection
            sql: string
            maxRows: number
            timeoutMs: number
        }[],
    }
    let failHistoryInsert = false

    const nextConnectorId = (org: string): string => {
        connectorSeq += 1
        if (org === ORG_A && !connectors.has(CONNECTOR_ID_A)) {
            return CONNECTOR_ID_A
        }
        if (org === ORG_B && !connectors.has(CONNECTOR_ID_B)) {
            return CONNECTOR_ID_B
        }
        return `connector-${String(connectorSeq)}`
    }

    const repository: ConnectorRepositoryShape = {
        listConnectors: (input: ConnectorListRecordInput) =>
            Effect.succeed(
                [...connectors.values()]
                    .filter(
                        (row) =>
                            row.organizationId === input.organizationId &&
                            (input.projectId === undefined ||
                                row.projectId === input.projectId) &&
                            (input.dialect === undefined ||
                                row.dialect === input.dialect) &&
                            (input.status === undefined ||
                                row.status === input.status)
                    )
                    .sort((left, right) => left.name.localeCompare(right.name))
                    .slice(0, input.limit ?? 200)
                    .map(publicRecord)
            ),
        findConnectorById: (id: string, organizationId: string) => {
            const row = connectors.get(id)
            if (row === undefined) return Effect.succeed(null)
            return Effect.succeed(
                row.organizationId === organizationId ? publicRecord(row) : null
            )
        },
        findConnectorCredentialById: (id: string, organizationId: string) => {
            calls.credentialReads += 1
            const row = connectors.get(id)
            if (row === undefined) return Effect.succeed(null)
            return Effect.succeed(
                row.organizationId === organizationId
                    ? (publicRecord(row) as ConnectorCredentialRecord)
                    : null
            ).pipe(
                Effect.map((record) =>
                    record === null
                        ? null
                        : {
                              ...record,
                              password: connectors.get(id)?.password ?? null,
                          }
                )
            )
        },
        findConnectorByName: (
            organizationId: string,
            name: string,
            excludeId?: string
        ) => {
            const row = [...connectors.values()].find(
                (candidate) =>
                    candidate.organizationId === organizationId &&
                    candidate.name === name &&
                    candidate.id !== excludeId
            )
            return Effect.succeed(row === undefined ? null : publicRecord(row))
        },
        insertConnector: (input: NewConnectorInput) => {
            calls.inserts.push(input)
            const now = new Date('2026-12-16T12:00:00.000Z')
            const id = nextConnectorId(input.organizationId)
            const row: StoredConnector = {
                id,
                organizationId: input.organizationId,
                projectId: input.projectId,
                name: input.name,
                dialect: input.dialect,
                host: input.host,
                port: input.port,
                database: input.database,
                username: input.username,
                sslMode: input.sslMode,
                options: input.options,
                hasSecret: input.password !== null,
                status: 'untested',
                lastTestedAt: null,
                lastTestResult: null,
                lastTestReason: null,
                createdBy: input.createdBy,
                updatedBy: input.createdBy,
                rowVersion: 1,
                createdAt: now,
                updatedAt: now,
                password: input.password,
            }
            connectors.set(id, row)
            return Effect.succeed(publicRecord(row))
        },
        updateConnector: (input) => {
            calls.updates.push(input)
            const row = connectors.get(input.id)
            if (row === undefined) return Effect.succeed(null)
            if (
                row.organizationId !== input.organizationId ||
                row.rowVersion !== input.expectedRowVersion
            ) {
                return Effect.succeed(null)
            }
            const patch = input.patch
            const updated: StoredConnector = {
                ...row,
                ...(patch.name === undefined ? {} : { name: patch.name }),
                ...(patch.projectId === undefined
                    ? {}
                    : { projectId: patch.projectId }),
                ...(patch.dialect === undefined
                    ? {}
                    : { dialect: patch.dialect }),
                ...(patch.host === undefined ? {} : { host: patch.host }),
                ...(patch.port === undefined ? {} : { port: patch.port }),
                ...(patch.database === undefined
                    ? {}
                    : { database: patch.database }),
                ...(patch.username === undefined
                    ? {}
                    : { username: patch.username }),
                ...(patch.sslMode === undefined
                    ? {}
                    : { sslMode: patch.sslMode }),
                ...(patch.options === undefined
                    ? {}
                    : { options: patch.options }),
                ...(patch.password === undefined
                    ? {}
                    : { password: patch.password }),
                ...(patch.resetTest
                    ? {
                          status: 'untested' as const,
                          lastTestedAt: null,
                          lastTestResult: null,
                          lastTestReason: null,
                      }
                    : {}),
                updatedBy: patch.updatedBy,
                updatedAt: new Date('2026-12-16T12:01:00.000Z'),
                rowVersion: row.rowVersion + 1,
                hasSecret: (patch.password ?? row.password) !== null,
            }
            connectors.set(input.id, updated)
            return Effect.succeed(publicRecord(updated))
        },
        setConnectorTestResult: (input: ConnectorTestResultPatch) => {
            calls.testResults.push(input)
            const row = connectors.get(input.id)
            if (row === undefined) return Effect.succeed(null)
            if (
                row.organizationId !== input.organizationId ||
                row.rowVersion !== input.expectedRowVersion
            ) {
                return Effect.succeed(null)
            }
            const updated: StoredConnector = {
                ...row,
                status: input.status,
                lastTestedAt: input.testedAt,
                lastTestResult: input.status,
                lastTestReason: input.reason,
                updatedBy: input.updatedBy,
                updatedAt: input.testedAt,
                rowVersion: row.rowVersion + 1,
            }
            connectors.set(input.id, updated)
            return Effect.succeed(publicRecord(updated))
        },
        deleteConnector: (input) => {
            const row = connectors.get(input.id)
            if (row === undefined) return Effect.succeed(false)
            if (
                row.organizationId !== input.organizationId ||
                (input.expectedRowVersion !== undefined &&
                    row.rowVersion !== input.expectedRowVersion)
            ) {
                return Effect.succeed(false)
            }
            connectors.delete(input.id)
            for (let index = history.length - 1; index >= 0; index -= 1) {
                if (history[index]?.connectorId === input.id) {
                    history.splice(index, 1)
                }
            }
            return Effect.succeed(true)
        },
        insertQueryHistory: (input: NewConnectorQueryInput) => {
            calls.historyInserts.push(input)
            if (failHistoryInsert) {
                return Effect.fail(
                    new StorageFailure({
                        cause: new Error('history store down'),
                    })
                )
            }
            historySeq += 1
            const row: ConnectorQueryRecord = {
                id:
                    historySeq === 1
                        ? HISTORY_ID
                        : `44444444-4444-4444-8444-${String(historySeq).padStart(12, '0')}`,
                connectorId: input.connectorId,
                organizationId: input.organizationId,
                actorId: input.actorId,
                sqlText: input.sqlText,
                rowCount: input.rowCount,
                durationMs: input.durationMs,
                status: input.status,
                error: input.error,
                createdAt: new Date(
                    `2026-12-16T12:0${String(Math.min(historySeq, 9))}:00.000Z`
                ),
            }
            history.push(row)
            return Effect.succeed(row)
        },
        listQueryHistory: (input) =>
            Effect.succeed(
                history
                    .filter(
                        (row) =>
                            row.connectorId === input.connectorId &&
                            row.organizationId === input.organizationId
                    )
                    .sort(
                        (left, right) =>
                            right.createdAt.getTime() - left.createdAt.getTime()
                    )
                    .slice(0, input.limit)
            ),
    }

    const driverState: {
        testResult: ConnectorDriverTestResult
        queryResult: ConnectorDriverQueryResult
    } = {
        testResult: { kind: 'ok', latencyMs: 4 },
        queryResult: {
            kind: 'ok',
            columns: ['id'],
            rows: [{ id: 1 }],
            truncated: false,
        },
    }

    const driver: ConnectorDriverShape = {
        testConnection: (input) =>
            Effect.sync(() => {
                calls.driverTests.push(input)
                return driverState.testResult
            }),
        executeReadOnlyQuery: (input) =>
            Effect.sync(() => {
                calls.driverQueries.push(input)
                return driverState.queryResult
            }),
    }

    const service = new ConnectorsService.live()
    const run = <A, E>(
        organizationId: string,
        effect: Effect.Effect<
            A,
            E,
            ConnectorRepository | ConnectorDriverPort | DatabasePort
        >
    ): Promise<A> =>
        runWithTenant(organizationId, () =>
            Effect.runPromise(
                effect.pipe(
                    Effect.provideService(ConnectorRepository, repository),
                    Effect.provideService(ConnectorDriverPort, driver),
                    Effect.provideService(DatabasePort, {
                        db: {} as never,
                    })
                )
            )
        )

    return {
        service,
        run,
        connectors,
        history,
        calls,
        driverState,
        setFailHistoryInsert: (value: boolean) => {
            failHistoryInsert = value
        },
    }
}

async function seedConnector(
    world: ReturnType<typeof makeWorld>,
    org = ORG_A,
    overrides: Partial<ConnectorsCreate> = {}
) {
    return world.run(
        org,
        world.service.create('user-1', createInput(overrides))
    )
}

describe('connector CRUD and tenant scoping', () => {
    it('creates a connector with normalized dialect, sealed input and secret-free view', async () => {
        const world = makeWorld()
        await expect(
            world.run(
                ORG_A,
                world.service.create(
                    'user-1',
                    createInput({ dialect: 'oracle' as never })
                )
            )
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorInvalidError' })

        const ok = await world.run(
            ORG_A,
            world.service.create(
                'user-1',
                createInput({ dialect: 'postgresql' })
            )
        )
        expect(ok.organizationId).toBe(ORG_A)
        expect(ok.dialect).toBe('postgres')
        expect(ok.port).toBe(5432)
        expect(ok.sslMode).toBe('prefer')
        expect(ok.hasSecret).toBe(true)
        expect(ok.status).toBe('untested')
        expect(ok.rowVersion).toBe(1)
        expect(JSON.stringify(ok)).not.toContain('top-secret')
        expect(Object.keys(ok)).not.toContain('password')
        expect(world.calls.inserts[0]?.password).toBe('top-secret')
        expect(world.calls.inserts[0]?.organizationId).toBe(ORG_A)
    })

    it('never carries a credential even if an extra field is attached to the record', () => {
        const record: ConnectorRecord = {
            id: CONNECTOR_ID_A,
            organizationId: ORG_A,
            projectId: null,
            name: 'Reporting',
            dialect: 'postgres',
            host: 'db.internal',
            port: 5432,
            database: 'analytics',
            username: 'reader',
            sslMode: 'prefer',
            options: {},
            hasSecret: true,
            status: 'untested',
            lastTestedAt: null,
            lastTestResult: null,
            lastTestReason: null,
            createdBy: 'user-1',
            updatedBy: null,
            rowVersion: 1,
            createdAt: new Date('2026-12-16T12:00:00.000Z'),
            updatedAt: new Date('2026-12-16T12:00:00.000Z'),
        }
        const view = toConnectorView({
            ...record,
            password: 'should-not-leak',
            passwordSealed: 'should-not-leak',
        } as ConnectorRecord)
        expect(JSON.stringify(view)).not.toContain('should-not-leak')
        expect(Object.keys(view)).not.toContain('password')
        expect(Object.keys(view)).not.toContain('passwordSealed')
    })

    it('rejects invalid fields and duplicate names with typed errors', async () => {
        const world = makeWorld()
        await expect(
            world.run(
                ORG_A,
                world.service.create(
                    'user-1',
                    createInput({ host: 'user:pass@db' })
                )
            )
        ).rejects.toMatchObject({
            _tag: 'DatabaseConnectorInvalidError',
            kind: 'validation',
        })
        await expect(
            world.run(
                ORG_A,
                world.service.create(
                    'user-1',
                    createInput({ password: undefined })
                )
            )
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorInvalidError' })
        expect(world.calls.inserts).toHaveLength(0)

        await seedConnector(world)
        await expect(
            world.run(ORG_A, world.service.create('user-2', createInput()))
        ).rejects.toMatchObject({
            _tag: 'DatabaseConnectorNameTakenError',
            kind: 'conflict',
        })
        // The same name is allowed in another tenant.
        const other = await seedConnector(world, ORG_B)
        expect(other.organizationId).toBe(ORG_B)
    })

    it('updates with optimistic concurrency, preserves the secret and resets status only on connection change', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        const connectorId = created.id
        world.driverState.testResult = { kind: 'ok', latencyMs: 1 }
        await world.run(ORG_A, world.service.test('user-1', connectorId))

        const renamed = await world.run(
            ORG_A,
            world.service.update('user-2', connectorId, {
                name: 'Reporting v2',
                rowVersion: 2,
            } satisfies ConnectorsUpdate)
        )
        expect(renamed.name).toBe('Reporting v2')
        expect(renamed.status).toBe('ok')
        expect(renamed.hasSecret).toBe(true)
        expect('password' in renamed).toBe(false)
        expect(world.calls.updates.at(-1)?.patch.password).toBeUndefined()
        expect(world.calls.updates.at(-1)?.patch.resetTest).toBe(false)

        await expect(
            world.run(
                ORG_A,
                world.service.update('user-2', connectorId, {
                    host: 'new.internal',
                    rowVersion: 1,
                })
            )
        ).rejects.toMatchObject({
            _tag: 'DatabaseConnectorStaleError',
            kind: 'conflict',
        })

        const changed = await world.run(
            ORG_A,
            world.service.update('user-2', connectorId, {
                host: 'new.internal',
                password: 'new-secret',
                rowVersion: 3,
            })
        )
        expect(changed.host).toBe('new.internal')
        expect(changed.status).toBe('untested')
        expect(changed.hasSecret).toBe(true)
        expect(JSON.stringify(changed)).not.toContain('new-secret')
        expect(world.calls.updates.at(-1)?.patch.password).toBe('new-secret')
        expect(world.calls.updates.at(-1)?.patch.resetTest).toBe(true)
    })

    it('rejects update validation errors and missing connectors', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        await expect(
            world.run(
                ORG_A,
                world.service.update('user-1', created.id, {
                    port: 70000,
                    rowVersion: 1,
                })
            )
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorInvalidError' })
        await expect(
            world.run(
                ORG_A,
                world.service.update('user-1', CONNECTOR_ID_B, {
                    name: 'x',
                    rowVersion: 1,
                })
            )
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        await expect(
            world.run(ORG_A, world.service.get(CONNECTOR_ID_B))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
    })

    it('enforces cross-tenant list/get/update/delete/test/query/history isolation', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        const id = created.id

        expect(await world.run(ORG_A, world.service.list())).toEqual({
            items: [expect.objectContaining({ id, organizationId: ORG_A })],
        })
        expect(await world.run(ORG_B, world.service.list())).toEqual({
            items: [],
        })
        await expect(
            world.run(ORG_B, world.service.get(id))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        await expect(
            world.run(
                ORG_B,
                world.service.update('user-b', id, {
                    name: 'stolen',
                    rowVersion: 1,
                })
            )
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        await expect(
            world.run(ORG_B, world.service.remove('user-b', id))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        await expect(
            world.run(ORG_B, world.service.test('user-b', id))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        await expect(
            world.run(
                ORG_B,
                world.service.query('user-b', id, { sql: 'SELECT 1' })
            )
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        await expect(
            world.run(ORG_B, world.service.history(id))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        expect(world.calls.driverTests).toHaveLength(0)
        expect(world.calls.driverQueries).toHaveLength(0)
        expect(world.calls.historyInserts).toHaveLength(0)
        expect(world.calls.updates).toHaveLength(0)
        expect(world.connectors.has(id)).toBe(true)

        const listedProject = await world.run(
            ORG_A,
            world.service.list({
                projectId: '99999999-9999-4999-8999-999999999999',
            })
        )
        expect(listedProject.items).toEqual([])
        await expect(
            world.run(
                ORG_A,
                world.service.remove('user-a', id, { rowVersion: 1 })
            )
        ).resolves.toEqual({ deleted: true })
    })
})

describe('connectivity test', () => {
    it('runs the driver SELECT 1 seam, persists ok and returns no secret', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        const result = await world.run(
            ORG_A,
            world.service.test('user-1', created.id)
        )
        expect(result.result.status).toBe('ok')
        expect(result.connector.status).toBe('ok')
        expect(result.connector.hasSecret).toBe(true)
        expect(JSON.stringify(result)).not.toContain('top-secret')
        expect(world.calls.driverTests).toHaveLength(1)
        expect(world.calls.driverTests[0]?.timeoutMs).toBe(5000)
        expect(world.calls.driverTests[0]?.connection.password).toBe(
            'top-secret'
        )
        expect(world.calls.testResults[0]).toMatchObject({
            status: 'ok',
            reason: null,
            updatedBy: 'user-1',
        })
    })

    it('persists failed status and throws a credential-free typed failure naming driver/server', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        world.driverState.testResult = {
            kind: 'failed',
            reason: 'connect failed postgres://app:top-secret@db.internal:5432/app password=top-secret',
        }
        const error = await world
            .run(ORG_A, world.service.test('user-1', created.id))
            .catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            _tag: 'DatabaseConnectorTestFailedError',
            kind: 'bad_gateway',
        })
        const message = (error as Error).message
        expect(message).toContain('driver=postgres')
        expect(message).toContain('server=db.internal:5432')
        expect(message).not.toContain('top-secret')
        expect(world.calls.testResults[0]).toMatchObject({
            status: 'failed',
        })
        expect(world.calls.testResults[0]?.reason).not.toContain('top-secret')
        expect(world.calls.testResults[0]?.reason).toContain('driver=postgres')
        expect(world.connectors.get(created.id)?.status).toBe('failed')
        expect(world.connectors.get(created.id)?.lastTestResult).toBe('failed')
    })

    it('persists a failed row and throws connector_driver_unavailable with the manual path', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        world.driverState.testResult = {
            kind: 'unavailable',
            dialect: 'oracle',
            manualPath: "use oracle's CLI client manually",
        }
        const error = await world
            .run(ORG_A, world.service.test('user-1', created.id))
            .catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            _tag: 'DatabaseConnectorDriverUnavailableError',
            kind: 'dependency_missing',
        })
        const message = (error as Error).message
        expect(message).toContain('connector_driver_unavailable')
        expect(message).toContain('oracle')
        expect(message).toContain("use oracle's CLI client manually")
        expect(world.calls.testResults[0]?.reason).toContain(
            'connector_driver_unavailable'
        )
        expect(world.connectors.get(created.id)?.status).toBe('failed')
    })

    it('refuses a missing connector in the caller tenant before calling the driver', async () => {
        const world = makeWorld()
        await expect(
            world.run(ORG_A, world.service.test('user-1', CONNECTOR_ID_A))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
        expect(world.calls.driverTests).toHaveLength(0)
    })
})

describe('read-only query execution and history', () => {
    it('executes a validated statement with caps, redacts history and returns audit info', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        world.driverState.queryResult = {
            kind: 'ok',
            columns: ['id', 'email'],
            rows: [
                { id: 1, email: 'a@example.com' },
                { id: 2, email: 'b@example.com' },
                { id: 3, email: 'c@example.com' },
            ],
            truncated: false,
        }
        const result = await world.run(
            ORG_A,
            world.service.query('operator-1', created.id, {
                sql: "SELECT id, email FROM users WHERE email = 'person@example.com';",
                maxRows: 2,
            })
        )
        expect(result.columns).toEqual(['id', 'email'])
        expect(result.rows).toHaveLength(2)
        expect(result.rowCount).toBe(2)
        expect(result.truncated).toBe(true)
        expect(result.audit).toMatchObject({
            historyId: HISTORY_ID,
            actorId: 'operator-1',
        })
        expect(typeof result.audit.createdAt).toBe('string')
        expect(JSON.stringify(result)).not.toContain('top-secret')
        expect(world.calls.driverQueries).toHaveLength(1)
        expect(world.calls.driverQueries[0]).toMatchObject({
            sql: "SELECT id, email FROM users WHERE email = 'person@example.com'",
            maxRows: 2,
            timeoutMs: 5000,
        })
        expect(world.calls.driverQueries[0]?.connection.password).toBe(
            'top-secret'
        )
        expect(world.calls.historyInserts[0]).toMatchObject({
            connectorId: created.id,
            organizationId: ORG_A,
            actorId: 'operator-1',
            rowCount: 2,
            status: 'ok',
            error: null,
        })
        expect(world.calls.historyInserts[0]?.sqlText).not.toContain(
            'person@example.com'
        )
        expect(world.calls.historyInserts[0]?.sqlText).toContain("'?'")

        const listed = await world.run(
            ORG_A,
            world.service.history(created.id, { limit: 10 })
        )
        expect(listed.items).toEqual([
            expect.objectContaining({
                id: HISTORY_ID,
                connectorId: created.id,
                actorId: 'operator-1',
                status: 'ok',
                rowCount: 2,
            }),
        ])
        expect(listed.items[0]?.sql).not.toContain('person@example.com')
    })

    it('refuses unsafe SQL with query_not_read_only, skips credential/driver and persists refused history', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        const error = await world
            .run(
                ORG_A,
                world.service.query('operator-1', created.id, {
                    sql: "SELECT 'secret-literal'; DROP TABLE users",
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            _tag: 'DatabaseConnectorQueryNotReadOnlyError',
            kind: 'validation',
        })
        const message = (error as Error).message
        expect(message.startsWith('query_not_read_only:')).toBe(true)
        expect(world.calls.credentialReads).toBe(0)
        expect(world.calls.driverQueries).toHaveLength(0)
        expect(world.calls.historyInserts).toHaveLength(1)
        expect(world.calls.historyInserts[0]).toMatchObject({
            status: 'refused',
            rowCount: null,
            durationMs: 0,
        })
        expect(world.calls.historyInserts[0]?.error).toContain(
            'query_not_read_only:'
        )
        expect(world.calls.historyInserts[0]?.sqlText).not.toContain(
            'secret-literal'
        )
        expect(world.history[0]?.status).toBe('refused')
        expect(error).toMatchObject({ historyId: HISTORY_ID })
    })

    it.each([
        ['', 'query_empty'],
        ['   ', 'query_empty'],
        ["SELECT 'unterminated", 'query_not_read_only'],
    ])('refuses invalid SQL (%j) with typed history', async (sql, code) => {
        const world = makeWorld()
        const created = await seedConnector(world)
        const error = await world
            .run(ORG_A, world.service.query('operator-1', created.id, { sql }))
            .catch((failure: unknown) => failure)
        if (code === 'query_empty') {
            expect(error).toMatchObject({
                _tag: 'DatabaseConnectorQueryInvalidError',
                kind: 'validation',
            })
            expect((error as Error).message.startsWith('query_empty:')).toBe(
                true
            )
        } else {
            expect(error).toMatchObject({
                _tag: 'DatabaseConnectorQueryNotReadOnlyError',
            })
        }
        expect(world.calls.historyInserts[0]?.status).toBe('refused')
        expect(world.calls.driverQueries).toHaveLength(0)
    })

    it('refuses out-of-cap limits with query_invalid and a refused history row', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        const error = await world
            .run(
                ORG_A,
                world.service.query('operator-1', created.id, {
                    sql: 'SELECT 1',
                    maxRows: 500,
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            _tag: 'DatabaseConnectorQueryInvalidError',
            kind: 'validation',
        })
        expect((error as Error).message.startsWith('query_invalid:')).toBe(true)
        expect(world.calls.historyInserts[0]).toMatchObject({
            status: 'refused',
        })
        expect(world.calls.historyInserts[0]?.error).toContain('query_invalid:')
        expect(world.calls.driverQueries).toHaveLength(0)
    })

    it('maps driver unavailable to typed connector_driver_unavailable and persists refused history', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        world.driverState.queryResult = {
            kind: 'unavailable',
            dialect: 'sqlite',
            manualPath: 'sqlite3 <database-file> "<query>"',
        }
        const error = await world
            .run(
                ORG_A,
                world.service.query('operator-1', created.id, {
                    sql: 'SELECT 1',
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            _tag: 'DatabaseConnectorDriverUnavailableError',
            kind: 'dependency_missing',
        })
        expect((error as Error).message).toContain(
            'connector_driver_unavailable'
        )
        expect((error as Error).message).toContain('sqlite3')
        expect(world.calls.historyInserts[0]).toMatchObject({
            status: 'refused',
        })
        expect(world.calls.historyInserts[0]?.error).toContain(
            'connector_driver_unavailable'
        )
        expect(error).toMatchObject({ historyId: HISTORY_ID })
    })

    it('sanitizes driver failures, persists failed history and never leaks credentials', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        world.driverState.queryResult = {
            kind: 'failed',
            reason: 'query failed at postgres://reader:top-secret@db.internal/analytics password=top-secret',
        }
        const error = await world
            .run(
                ORG_A,
                world.service.query('operator-1', created.id, {
                    sql: 'SELECT * FROM users',
                })
            )
            .catch((failure: unknown) => failure)
        expect(error).toMatchObject({
            _tag: 'DatabaseConnectorQueryFailedError',
            kind: 'bad_gateway',
        })
        const message = (error as Error).message
        expect(message).toContain('driver=postgres')
        expect(message).toContain('server=db.internal:5432')
        expect(message).not.toContain('top-secret')
        expect(world.calls.historyInserts[0]).toMatchObject({
            status: 'failed',
            rowCount: null,
        })
        expect(world.calls.historyInserts[0]?.error).toContain(
            'driver=postgres'
        )
        expect(world.calls.historyInserts[0]?.error).not.toContain('top-secret')
    })

    it('fails instead of returning success when the audit/history insert fails', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        world.setFailHistoryInsert(true)
        await expect(
            world.run(
                ORG_A,
                world.service.query('operator-1', created.id, {
                    sql: 'SELECT 1',
                })
            )
        ).rejects.toMatchObject({ _tag: 'StorageFailure' })
    })

    it('returns history newest first and hides another tenant history', async () => {
        const world = makeWorld()
        const created = await seedConnector(world)
        await world.run(
            ORG_A,
            world.service.query('operator-1', created.id, { sql: 'SELECT 1' })
        )
        await world.run(
            ORG_A,
            world.service.query('operator-2', created.id, { sql: 'SELECT 2' })
        )
        const history = await world.run(
            ORG_A,
            world.service.history(created.id, { limit: 10 })
        )
        expect(history.items).toHaveLength(2)
        expect(history.items[0]?.actorId).toBe('operator-2')
        expect(history.items[1]?.actorId).toBe('operator-1')
        await expect(
            world.run(ORG_B, world.service.history(created.id))
        ).rejects.toMatchObject({ _tag: 'DatabaseConnectorNotFoundError' })
    })

    it('uses the connector dialect for validation and history redaction', async () => {
        const world = makeWorld()
        const mysql = await seedConnector(world, ORG_A, {
            dialect: 'mysql',
        })
        const refused = await world
            .run(
                ORG_A,
                world.service.query('operator-1', mysql.id, {
                    sql: 'SELECT 1 /*!50000 ; DROP TABLE t */',
                })
            )
            .catch((failure: unknown) => failure)
        expect(refused).toMatchObject({
            _tag: 'DatabaseConnectorQueryNotReadOnlyError',
            kind: 'validation',
        })
        expect(world.calls.driverQueries).toHaveLength(0)
        expect(world.calls.historyInserts[0]).toMatchObject({
            status: 'refused',
        })
        expect(world.calls.historyInserts[0]?.error).toContain(
            'executable comments'
        )
        expect(world.calls.historyInserts[0]?.sqlText).toBe('SELECT 1')

        const allowed = await world.run(
            ORG_A,
            world.service.query('operator-1', mysql.id, {
                sql: 'SELECT 1 # hidden comment secret\n',
            })
        )
        expect(allowed.rowCount).toBe(1)
        expect(world.calls.driverQueries[0]?.sql).toBe('SELECT 1')
        expect(world.calls.historyInserts[1]).toMatchObject({
            status: 'ok',
            sqlText: 'SELECT 1',
        })
        expect(JSON.stringify(world.calls.historyInserts)).not.toContain(
            'secret'
        )
    })
})
