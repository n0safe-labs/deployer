import { getTableColumns } from 'drizzle-orm'
import { PgDialect } from 'drizzle-orm/pg-core'
import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    devSessionEvents,
    devSessions,
    serviceEnvironmentCapabilities,
} from '@deployer/schema/global/runtime/dev-session'
import type { ProjectAccessRepositoryShape } from '@deployer/shared/core/modules/project/repositories/project-access.repository'
import type { ProjectAccessShape } from '@deployer/shared/core/modules/project/services/project-access.service'

import type {
    DeploymentRuntimeRunner,
    RuntimeExecutionInput,
    RuntimeExecutionResult,
} from '../runners/runtime-runner.interface'

import {
    DEV_SESSION_WRITE_ROLES,
    ProjectAccessDevSessionAccess,
} from './dev-sessions.access'
import { hashDevSessionToken } from './dev-session-token'
import { DevSessionRefused } from './dev-sessions.errors'
import {
    DevSessionAccessPort,
    DevSessionClockPort,
    DevSessionIdPort,
    DevSessionRepositoryPort,
    DevSessionRunnerProbePort,
    DevSessionServiceResolverPort,
    DevSessionTokenGeneratorPort,
    DevSessionWorkloadProvisionerPort,
} from './dev-sessions.ports'
import { createRunnerDevSessionProvisioner } from './dev-sessions.provisioner'
import { createDevSessionRunnerProbeShape } from './dev-sessions.probe'
import { DevSessionRepositoryImpl } from './dev-sessions.repository'
import { DeploymentDevSessionServiceResolver } from './dev-sessions.resolver'
import { DevSessionsService } from './dev-sessions.service'
import type { ServiceEnvironmentCapability } from './dev-sessions.types'

/**
 * Integration shape (D04 phase 2): the REAL `DevSessionRepositoryImpl`,
 * `DeploymentDevSessionServiceResolver` and `ProjectAccessDevSessionAccess`
 * over a Drizzle-shaped in-memory executor (replicated from
 * `dev-sessions.repository.spec.ts` — its fake is not exported), plus the
 * real provisioner/probe bindings over a fake runner implementing the real
 * `DeploymentRuntimeRunner` interface. No Docker, no database.
 */

const T0 = new Date('2026-01-01T00:00:00.000Z')
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const PROJECT_ID = 'project-1'
const ACTOR = 'user-1'

type FakeRow = Record<string, unknown>

const dialect = new PgDialect()

function columnEntries(
    table: unknown
): readonly (readonly [string, { readonly name: string }])[] {
    const columns = getTableColumns(table as never) as Record<
        string,
        { readonly name: string }
    >
    return Object.entries(columns)
}

function columnKey(table: unknown, dbName: string): string {
    for (const [key, column] of columnEntries(table)) {
        if (column.name === dbName) return key
    }
    throw new Error(`fake db: no column named '${dbName}' on table`)
}

function valuesEqual(left: unknown, right: unknown): boolean {
    if (left instanceof Date && right instanceof Date) {
        return left.getTime() === right.getTime()
    }
    return left === right
}

function compareValues(left: unknown, right: unknown): number {
    if (left instanceof Date && right instanceof Date) {
        return left.getTime() - right.getTime()
    }
    if (typeof left === 'string' && typeof right === 'string') {
        return left < right ? -1 : left > right ? 1 : 0
    }
    if (typeof left === 'number' && typeof right === 'number') {
        return left - right
    }
    if (left === right) return 0
    return String(left) < String(right) ? -1 : 1
}

function createFakeDb() {
    const tables = new Map<unknown, FakeRow[]>()

    const rowsOf = (table: unknown): FakeRow[] => {
        let rows = tables.get(table)
        if (rows === undefined) {
            rows = []
            tables.set(table, rows)
        }
        return rows
    }

    const matches = (table: unknown, row: FakeRow, fragment: unknown) => {
        if (fragment === undefined) return true
        const query = dialect.sqlToQuery(fragment as never)
        return query.sql.split(/\s+and\s+/i).every((part) => {
            const match = part.match(
                /"([a-z_][a-z0-9_]*)"\s*(=|in)\s*(\$(\d+)|\(([^)]*)\))/i
            )
            if (match === null) {
                throw new Error(
                    `fake db: cannot evaluate WHERE part '${part}' of '${query.sql}'`
                )
            }
            const key = columnKey(table, match[1] ?? '')
            if ((match[2] ?? '').toLowerCase() === '=') {
                return valuesEqual(row[key], query.params[Number(match[4]) - 1])
            }
            const indices = [...(match[5] ?? '').matchAll(/\$(\d+)/g)].map(
                (entry) => Number(entry[1])
            )
            return indices.some((index) =>
                valuesEqual(row[key], query.params[index - 1])
            )
        })
    }

    const orderComparator =
        (table: unknown, fragments: readonly unknown[]) =>
        (left: FakeRow, right: FakeRow): number => {
            for (const fragment of fragments) {
                const query = dialect.sqlToQuery(fragment as never)
                const match = query.sql.match(
                    /"([a-z_][a-z0-9_]*)"\s+(asc|desc)/i
                )
                if (match === null) {
                    throw new Error(
                        `fake db: cannot evaluate ORDER BY '${query.sql}'`
                    )
                }
                const key = columnKey(table, match[1] ?? '')
                const compared = compareValues(left[key], right[key])
                if (compared !== 0) {
                    return (match[2] ?? '').toLowerCase() === 'desc'
                        ? -compared
                        : compared
                }
            }
            return 0
        }

    const targetKeysOf = (
        table: unknown,
        target: unknown
    ): readonly string[] => {
        if (!Array.isArray(target) || target.length === 0) return ['id']
        return target.map((column) => {
            const name = (column as { readonly name: string }).name
            return columnKey(table, name)
        })
    }

    class FakeQuery implements PromiseLike<FakeRow[]> {
        private mode: 'select' | 'insert' | 'update' = 'select'
        private table: unknown
        private whereFragment: unknown
        private readonly orderFragments: unknown[] = []
        private limitCount: number | undefined
        private insertRows: FakeRow[] = []
        private conflictAction: 'update' | 'nothing' | undefined
        private conflictSet: Record<string, unknown> | undefined
        private conflictTarget: unknown
        private patch: Record<string, unknown> | undefined

        select(): FakeQuery {
            this.mode = 'select'
            return this
        }

        from(table: unknown): FakeQuery {
            this.table = table
            return this
        }

        where(fragment: unknown): FakeQuery {
            this.whereFragment = fragment
            return this
        }

        orderBy(...fragments: unknown[]): FakeQuery {
            this.orderFragments.push(...fragments)
            return this
        }

        limit(count: number): FakeQuery {
            this.limitCount = count
            return this
        }

        insert(table: unknown): FakeQuery {
            this.mode = 'insert'
            this.table = table
            return this
        }

        values(input: FakeRow | readonly FakeRow[]): FakeQuery {
            this.insertRows = Array.isArray(input) ? [...input] : [input]
            return this
        }

        onConflictDoUpdate(config: {
            readonly target?: unknown
            readonly set?: Record<string, unknown>
        }): FakeQuery {
            this.conflictAction = 'update'
            this.conflictTarget = config.target
            this.conflictSet = config.set
            return this
        }

        onConflictDoNothing(config?: { readonly target?: unknown }): FakeQuery {
            this.conflictAction = 'nothing'
            this.conflictTarget = config?.target
            return this
        }

        update(table: unknown): FakeQuery {
            this.mode = 'update'
            this.table = table
            return this
        }

        set(patch: Record<string, unknown>): FakeQuery {
            this.patch = patch
            return this
        }

        returning(): Promise<FakeRow[]> {
            return Promise.resolve(this.execute())
        }

        then<TFulfilled, TRejected>(
            onFulfilled?:
                | ((value: FakeRow[]) => TFulfilled | PromiseLike<TFulfilled>)
                | null,
            onRejected?:
                ((reason: unknown) => TRejected | PromiseLike<TRejected>) | null
        ): PromiseLike<TFulfilled | TRejected> {
            return Promise.resolve()
                .then(() => this.execute())
                .then(onFulfilled, onRejected)
        }

        private execute(): FakeRow[] {
            const stored = rowsOf(this.table)
            if (this.mode === 'select') {
                let rows = stored.filter((row) =>
                    matches(this.table, row, this.whereFragment)
                )
                if (this.orderFragments.length > 0) {
                    rows = [...rows].sort(
                        orderComparator(this.table, this.orderFragments)
                    )
                }
                if (this.limitCount !== undefined) {
                    rows = rows.slice(0, this.limitCount)
                }
                return rows.map((row) => ({ ...row }))
            }
            if (this.mode === 'update') {
                const updated: FakeRow[] = []
                for (let index = 0; index < stored.length; index += 1) {
                    const current = stored[index]
                    if (current === undefined) continue
                    if (!matches(this.table, current, this.whereFragment)) {
                        continue
                    }
                    const next = { ...current, ...(this.patch ?? {}) }
                    stored[index] = next
                    updated.push({ ...next })
                }
                return updated
            }
            const inserted: FakeRow[] = []
            const keys = targetKeysOf(this.table, this.conflictTarget)
            for (const values of this.insertRows) {
                const existingIndex = stored.findIndex((row) =>
                    keys.every((key) => valuesEqual(row[key], values[key]))
                )
                if (existingIndex === -1) {
                    const row = { ...values }
                    stored.push(row)
                    inserted.push({ ...row })
                } else if (this.conflictAction === 'update') {
                    const current = stored[existingIndex]
                    if (current === undefined) continue
                    const merged = { ...current, ...(this.conflictSet ?? {}) }
                    stored[existingIndex] = merged
                    inserted.push({ ...merged })
                }
            }
            return inserted
        }
    }

    const db = {
        select: () => new FakeQuery().select(),
        insert: (table: unknown) => new FakeQuery().insert(table),
        update: (table: unknown) => new FakeQuery().update(table),
    }

    return { db, rowsOf }
}

function makeResult(): RuntimeExecutionResult {
    return {
        containerId: 'container-int-1',
        containerName: 'deployer-dev-111111111111-dev-int00001',
        containerImage: 'ghcr.io/acme/api-dev-dev-int00001',
        routeVerification: {
            applied: false,
            syncResult: {
                configId: SERVICE_ID,
                configName: SERVICE_ID,
                action: 'skipped_no_ingress',
                message:
                    'network.egress=none: the workload is not attached to the platform network, so no route is published',
                syncedAt: null,
            },
            healthSummary: null,
            attempts: 0,
            verifiedAt: T0.toISOString(),
        },
        healthGate: {
            passed: true,
            mode: 'container_running',
            containerId: 'container-int-1',
            healthCheckUrl: null,
            healthCheckPath: null,
            maxRetries: 10,
            retryIntervalMs: 2_000,
            verifiedAt: T0.toISOString(),
        },
    }
}

function makeFakeRunner(capabilities: DeploymentRuntimeRunner['capabilities']) {
    const calls: RuntimeExecutionInput[] = []
    const runner: DeploymentRuntimeRunner = {
        runnerType: 'docker',
        ...(capabilities === undefined ? {} : { capabilities }),
        executeRuntime: (input) => {
            calls.push(input)
            return Effect.succeed(makeResult())
        },
    }
    return { runner, calls }
}

function developmentCapability(): ServiceEnvironmentCapability {
    return {
        serviceId: SERVICE_ID,
        environment: 'development',
        kind: 'development',
        enabled: true,
        allowDeployment: false,
        allowPreview: true,
        allowDevSession: true,
        enabledBy: 'admin-1',
        enabledAt: T0,
        updatedBy: 'admin-1',
        updatedAt: T0,
    }
}

function makeHarness(runner: DeploymentRuntimeRunner) {
    const fake = createFakeDb()
    const repository = new DevSessionRepositoryImpl({ db: fake.db } as never)

    let idCounter = 0
    let tokenCounter = 0

    const deployments = {
        getServiceProjectId: vi.fn(async () => PROJECT_ID),
        findLatestSuccessfulDeploymentForServiceEnvironment: vi.fn(
            async () => ({
                containerImage: `ghcr.io/acme/api@sha256:${'a'.repeat(64)}`,
            })
        ),
    }
    const resolver = new DeploymentDevSessionServiceResolver(deployments)

    const assertProjectAccess = vi.fn(() =>
        Effect.succeed({ id: PROJECT_ID, ownerId: 'owner-1' })
    )
    const projectAccess = {
        assertProjectAccess,
    } as unknown as ProjectAccessShape
    const projectAccessRepository: ProjectAccessRepositoryShape = {
        findProjectById: vi.fn(() =>
            Effect.succeed({ id: PROJECT_ID, ownerId: 'owner-1' })
        ),
        findCollaboratorByUserAndProject: vi.fn(() => Effect.succeed(null)),
    } as unknown as ProjectAccessRepositoryShape
    const access = new ProjectAccessDevSessionAccess(
        deployments,
        projectAccess,
        projectAccessRepository
    )

    const provisioner = createRunnerDevSessionProvisioner({
        runner,
        readLogTail: () => Effect.succeed(['dev boot ok']),
    })
    const probe = createDevSessionRunnerProbeShape(runner)

    const service = new DevSessionsService.live()
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        (effect as Effect.Effect<A, E>).pipe(
            Effect.provideService(
                DevSessionRepositoryPort,
                repository as unknown as DevSessionRepositoryPort['Service']
            ),
            Effect.provideService(
                DevSessionWorkloadProvisionerPort,
                provisioner as unknown as DevSessionWorkloadProvisionerPort['Service']
            ),
            Effect.provideService(
                DevSessionServiceResolverPort,
                resolver as unknown as DevSessionServiceResolverPort['Service']
            ),
            Effect.provideService(
                DevSessionRunnerProbePort,
                probe as unknown as DevSessionRunnerProbePort['Service']
            ),
            Effect.provideService(DevSessionClockPort, {
                now: () => Effect.succeed(new Date(T0)),
            } as unknown as DevSessionClockPort['Service']),
            Effect.provideService(DevSessionIdPort, {
                newId: () =>
                    Effect.succeed(
                        `id-${String((idCounter += 1)).padStart(5, '0')}`
                    ),
            } as unknown as DevSessionIdPort['Service']),
            Effect.provideService(DevSessionTokenGeneratorPort, {
                generate: () => {
                    tokenCounter += 1
                    return Effect.succeed({
                        token: `token-${tokenCounter}`,
                        tokenId: `tok-${tokenCounter}`,
                    })
                },
            } as unknown as DevSessionTokenGeneratorPort['Service']),
            Effect.provideService(
                DevSessionAccessPort,
                access as unknown as DevSessionAccessPort['Service']
            )
        ) as Effect.Effect<A, E>

    const run = <A, E>(effect: Effect.Effect<A, E, unknown>): Promise<A> =>
        Effect.runPromise(provide(effect as never) as Effect.Effect<A, E>)
    const exit = async <A, E>(
        effect: Effect.Effect<A, E, unknown>
    ): Promise<Exit.Exit<A, E>> =>
        Effect.runPromise(
            Effect.exit(provide(effect as never) as Effect.Effect<A, E>)
        )

    const enableDevelopment = () =>
        run(repository.upsertCapability(developmentCapability()))

    return {
        fake,
        repository,
        service,
        run,
        exit,
        enableDevelopment,
        deployments,
        assertProjectAccess,
    }
}

const startEffect = (h: ReturnType<typeof makeHarness>) =>
    h.service.start({ serviceId: SERVICE_ID, actor: ACTOR })

describe('dev-sessions integration over the real repository (fake executor + fake runner)', () => {
    it('(a) refuses dev_sessions_unsupported and never calls the runner when facts are unset', async () => {
        const { runner, calls } = makeFakeRunner(undefined)
        const h = makeHarness(runner)
        await h.enableDevelopment()

        const exit = await h.exit(startEffect(h))

        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            const error = Cause.squash(exit.cause)
            expect(error).toBeInstanceOf(DevSessionRefused)
            expect((error as DevSessionRefused).code).toBe(
                'dev_sessions_unsupported'
            )
            expect((error as DevSessionRefused).reason).toContain(
                'missing fact'
            )
        }
        expect(calls).toHaveLength(0)
        // No session row at all (certainly none running), no ledger churn.
        expect(h.fake.rowsOf(devSessions)).toHaveLength(0)
        expect(h.fake.rowsOf(devSessionEvents)).toHaveLength(0)
        // The capability row itself is real and readable through the repo.
        expect(
            await h.run(h.repository.findCapability(SERVICE_ID, 'development'))
        ).toMatchObject({ enabled: true, allowDevSession: true })
    })

    it('(b) starts, persists hash-only row + ordered ledger, and returns the token once when facts are proven', async () => {
        const { runner, calls } = makeFakeRunner({
            execSupported: true,
            isolationSupported: true,
        })
        const h = makeHarness(runner)
        await h.enableDevelopment()

        const answer = await h.run(startEffect(h))

        expect(answer.alreadyRunning).toBe(false)
        expect(answer.token).toBe('token-1')
        expect(answer.session.state).toBe('running')
        expect(answer.session.workloadRef).toBe('container-int-1')
        expect(answer.session.logTail).toEqual(['dev boot ok'])
        expect(answer.session.projectId).toBe(PROJECT_ID)
        // Resolver stripped the digest; service suffixing stays valid.
        expect(answer.session.imageTag).toBe(
            `ghcr.io/acme/api-dev-${answer.session.environmentSuffix}`
        )
        expect(calls).toHaveLength(1)
        expect(calls[0]?.artifact.containerImage).toBe(answer.session.imageTag)
        expect(calls[0]?.deployment.network?.egress.mode).toBe('none')

        // Access went through the real access binding with write roles.
        expect(h.assertProjectAccess).toHaveBeenCalledWith(PROJECT_ID, ACTOR, [
            ...DEV_SESSION_WRITE_ROLES,
        ])

        // Persisted row: hash only, plaintext nowhere in the stored row.
        const storedRows = h.fake.rowsOf(devSessions)
        expect(storedRows).toHaveLength(1)
        const [stored] = storedRows
        expect(stored?.tokenHash).toBe(hashDevSessionToken('token-1'))
        expect(stored?.tokenHash).not.toBe('token-1')
        expect(Object.keys(stored ?? {})).not.toContain('token')
        expect(JSON.stringify(stored)).not.toContain('token-1')
        expect(stored?.state).toBe('running')
        expect(stored?.workloadRef).toBe('container-int-1')

        // Capability row persisted through the real repository upsert.
        expect(h.fake.rowsOf(serviceEnvironmentCapabilities)).toHaveLength(1)

        // Ledger appended in order through the real repository.
        const events = await h.run(h.repository.listEvents(answer.session.id))
        expect(events.map((event) => event.eventType)).toEqual([
            'requested',
            'provisioning_started',
            'token_issued',
            'running',
        ])
        expect(
            h.fake.rowsOf(devSessionEvents).map((row) => row.eventType)
        ).toEqual([
            'requested',
            'provisioning_started',
            'token_issued',
            'running',
        ])

        // Second start: same live session, token never re-revealed,
        // no second provisioning through the runner.
        const second = await h.run(startEffect(h))
        expect(second.alreadyRunning).toBe(true)
        expect(second.token).toBeNull()
        expect(second.session.id).toBe(answer.session.id)
        expect(calls).toHaveLength(1)
        expect(h.fake.rowsOf(devSessions)).toHaveLength(1)
    })
})
