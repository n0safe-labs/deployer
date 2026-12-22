import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    RuntimeConflict,
    RuntimeInvalid,
    RuntimeNotFound,
} from '../../core/runtime.errors'
import { ManagedDatabaseService } from '../database/services/managed-database/managed-database.service'
import { ManagedDatabaseLifecycleService } from '../database/services/managed-database-lifecycle/managed-database-lifecycle.service'
import { DatabaseBranchStore } from '../deployment/database/repositories/database-branch.repository'
import { DatabaseBranchService } from '../deployment/database/services/database-branch.service'

import {
    RuntimeAppDatabasesService,
    type RuntimeAppDatabasesServiceOptions,
} from './runtime-app.databases.service'
import {
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import {
    RuntimeAppG03Repository,
    type RuntimeAppG03AuditEvent,
    type RuntimeAppG03RepositoryShape,
} from './runtime-app.g03.repository'

import type { WorkloadManagedDatabaseRow } from './runtime-app.g03.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const SOURCE_ID = '66666666-6666-4666-8666-666666666666'
const SECOND_DB_ID = '66666666-6666-4666-8666-666666666667'
const BRANCH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const CLONE_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb'
const OTHER_BRANCH_ID = 'cccccccc-cccc-4ccc-8ccc-cccccccccccc'
const ACTUAL_PASSWORD = 'ACTUAL-SECRET-PASSWORD'
const OWNER = `workload:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222`

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'runtime',
    sub: 'wl_1',
    serviceId: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    node: 'node_a',
    projectId: '33333333-3333-4333-8333-333333333333',
    organizationId: '44444444-4444-4444-8444-444444444444',
    environment: 'production',
    environmentId: '55555555-5555-4555-8555-555555555555',
    scopes: ['database.read', 'database.write'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01',
    iat: 1_800_000_000,
    exp: 1_800_000_060,
}

function dbRow(
    overrides: Partial<WorkloadManagedDatabaseRow> = {}
): WorkloadManagedDatabaseRow {
    return {
        id: SOURCE_ID,
        projectId: claims.projectId,
        serviceId: claims.serviceId,
        name: 'shop-db',
        engine: 'postgres',
        port: 5432,
        databaseName: 'shop',
        username: 'app',
        status: 'running',
        publicPort: null,
        publicPortExpiresAt: null,
        metadata: null,
        createdAt: new Date('2026-01-01T00:00:00.000Z'),
        updatedAt: new Date('2026-01-01T00:00:00.000Z'),
        ...overrides,
    }
}

type FakeBranchRow = {
    id: string
    projectId: string
    sourceDatabaseId: string
    name: string
    databaseName: string
    engine: string
    mode: string
    status: string
    expiresAt: Date | null
    createdBy: string | null
    lastError: string | null
    metadata: Record<string, unknown> | null
    createdAt: Date
    updatedAt: Date
    deletedAt: Date | null
}

function branchRow(overrides: Partial<FakeBranchRow> = {}): FakeBranchRow {
    return {
        id: BRANCH_ID,
        projectId: claims.projectId,
        sourceDatabaseId: SOURCE_ID,
        name: 'shop-db-feature-a',
        databaseName: 'br_feature_a',
        engine: 'postgres',
        mode: 'live',
        status: 'ready',
        expiresAt: new Date(NOW.getTime() + 3600_000),
        createdBy: claims.sub,
        lastError: null,
        metadata: {
            owner: OWNER,
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
        },
        createdAt: new Date(NOW.getTime() - 60_000),
        updatedAt: new Date(NOW.getTime() - 30_000),
        deletedAt: null,
        ...overrides,
    }
}

type HarnessOptions = {
    rows?: WorkloadManagedDatabaseRow[]
    branches?: FakeBranchRow[]
    connectionHelperError?: unknown
    connectionHelperResult?: Record<string, unknown>
    rotateImpl?: (input: {
        databaseId: string
        actor: string | null
    }) => Effect.Effect<unknown, unknown>
    branchGetImpl?: (branchId: string) => Effect.Effect<unknown, unknown>
    branchCreateImpl?: (
        input: Record<string, unknown>
    ) => Effect.Effect<unknown, unknown>
    branchRemoveImpl?: (
        branchId: string
    ) => Effect.Effect<unknown, unknown>
    findByIdFails?: boolean
}

function harness(options: HarnessOptions = {}) {
    const audits: RuntimeAppG03AuditEvent[] = []
    const rows = options.rows ?? [dbRow()]
    const branchRows = [...(options.branches ?? [branchRow()])]
    const lifecycleCalls: { databaseId: string; actor: string | null }[] = []
    const branchCreateInputs: Record<string, unknown>[] = []
    const branchRemoved: string[] = []
    const expireCalls: { now: Date; sourceDatabaseId?: string }[] = []
    const listOwnedCalls: { owner: string; limit: number | undefined }[] = []

    const repository: RuntimeAppG03RepositoryShape = {
        workloadStorageSource: () => Promise.resolve(null),
        findProjectBucket: () => Promise.resolve(null),
        countAllowedPresigns: () => Promise.resolve(0),
        recordAudit: (event) => {
            audits.push(event)
            return Promise.resolve()
        },
        activeLeasesForWorkloadBucket: () => Promise.resolve([]),
        markLeaseStatus: () => Promise.resolve(),
        insertLease: () => Promise.resolve({ id: BRANCH_ID }),
        managedDatabasesForWorkload: (c) =>
            Promise.resolve(
                rows.filter(
                    (row) =>
                        row.projectId === c.projectId &&
                        row.serviceId === c.serviceId
                )
            ),
    }

    const managedDatabases = {
        connectionHelper: vi.fn((_databaseId: string) => {
            if (options.connectionHelperError !== undefined) {
                return Effect.fail(options.connectionHelperError)
            }
            return Effect.succeed(
                options.connectionHelperResult ?? {
                    engine: 'postgres',
                    host: 'db-33333333-shop-db',
                    port: 5432,
                    database: 'shop',
                    username: 'app',
                    publicPort: null,
                    urlTemplate:
                        'postgres://app:<password>@db-33333333-shop-db:5432/shop',
                    envSnippet:
                        "DATABASE_URL='postgres://app:<password>@db-33333333-shop-db:5432/shop'\nDATABASE_PASSWORD='<password>'",
                    commands: [
                        {
                            id: 'psql',
                            label: 'psql',
                            command: 'psql "$DATABASE_URL"',
                        },
                    ],
                    note: 'Replace <password> with the one-time reveal.',
                    password: ACTUAL_PASSWORD,
                }
            )
        }),
    }

    const lifecycle = {
        rotateCredentials: vi.fn(
            (input: { databaseId: string; actor: string | null }) => {
                lifecycleCalls.push(input)
                if (options.rotateImpl !== undefined) {
                    return options.rotateImpl(input)
                }
                return Effect.succeed({
                    id: 'operation-1',
                    databaseId: input.databaseId,
                    kind: 'rotate_credentials',
                    status: 'succeeded',
                })
            }
        ),
    }

    const viewFor = (row: FakeBranchRow) => {
        const usable =
            row.status === 'ready' &&
            (row.expiresAt === null || row.expiresAt.getTime() > NOW.getTime())
        return {
            ...row,
            usable,
            connection: usable
                ? {
                      engine: row.engine,
                      host: 'db-33333333-shop-db',
                      port: 5432,
                      database: row.databaseName,
                      username: 'app',
                  }
                : null,
        }
    }

    const branchStore = {
        listOwnedBy: vi.fn((owner: string, limit?: number) => {
            listOwnedCalls.push({ owner, limit })
            return Effect.succeed(
                branchRows.filter(
                    (row) =>
                        row.metadata?.owner === owner && row.deletedAt === null
                )
            )
        }),
        findById: vi.fn((branchId: string) => {
            if (options.findByIdFails === true) {
                return Effect.fail(
                    new RuntimeConflict({
                        reason: 'Failed to read the database branch',
                    })
                )
            }
            return Effect.succeed(
                branchRows.find((row) => row.id === branchId) ?? null
            )
        }),
        countActiveBySource: vi.fn(() => Effect.succeed(0)),
        findBySourceAndName: vi.fn(() => Effect.succeed(null)),
        insert: vi.fn(() => Effect.die('must not insert directly')),
    }

    const branchService = {
        get: vi.fn((branchId: string) => {
            if (options.branchGetImpl !== undefined) {
                return options.branchGetImpl(branchId)
            }
            const row = branchRows.find(
                (candidate) => candidate.id === branchId
            )
            if (row === undefined) {
                return Effect.fail(
                    new RuntimeNotFound({
                        reason: `Database branch "${branchId}" was not found`,
                    })
                )
            }
            return Effect.succeed(viewFor(row))
        }),
        create: vi.fn((input: Record<string, unknown>) => {
            branchCreateInputs.push(input)
            if (options.branchCreateImpl !== undefined) {
                return options.branchCreateImpl(input)
            }
            const created: FakeBranchRow = {
                id: BRANCH_ID,
                projectId: String(input.projectId),
                sourceDatabaseId: String(input.sourceDatabaseId),
                name: `shop-db-${String(input.name)}`,
                databaseName: 'br_feature_a',
                engine: 'postgres',
                mode: String(input.mode),
                status: 'ready',
                expiresAt:
                    input.ttlSeconds === undefined
                        ? null
                        : new Date(
                              NOW.getTime() + Number(input.ttlSeconds) * 1000
                          ),
                createdBy: String(input.createdBy),
                lastError: null,
                metadata: {
                    ...(input.metadata as Record<string, unknown>),
                    ...(typeof input.cloneOfBranchId === 'string'
                        ? { cloneOfBranchId: input.cloneOfBranchId }
                        : {}),
                },
                createdAt: NOW,
                updatedAt: NOW,
                deletedAt: null,
            }
            branchRows.push(created)
            return Effect.succeed(viewFor(created))
        }),
        remove: vi.fn((branchId: string) => {
            branchRemoved.push(branchId)
            if (options.branchRemoveImpl !== undefined) {
                return options.branchRemoveImpl(branchId)
            }
            const row = branchRows.find(
                (candidate) => candidate.id === branchId
            )
            return Effect.succeed({
                success: true as const,
                id: branchId,
                message: `Branch "${row?.name ?? branchId}" deleted`,
            })
        }),
        expireDue: vi.fn((input: { now: Date; sourceDatabaseId?: string }) => {
            expireCalls.push(input)
            return Effect.succeed({
                sourceDatabaseId: input.sourceDatabaseId ?? null,
                checked: 1,
                expired: 1,
                failed: 0,
            })
        }),
    }

    const context = Context.empty().pipe(
        Context.add(RuntimeAppG03Repository, repository),
        Context.add(ManagedDatabaseService, managedDatabases as never),
        Context.add(ManagedDatabaseLifecycleService, lifecycle as never),
        Context.add(DatabaseBranchService, branchService as never),
        Context.add(DatabaseBranchStore, branchStore as never)
    )
    return {
        audits,
        rows,
        branchRows,
        lifecycleCalls,
        branchCreateInputs,
        branchRemoved,
        expireCalls,
        listOwnedCalls,
        managedDatabases,
        lifecycle,
        branchStore,
        branchService,
        context,
        serviceOptions: {
            now: () => NOW,
        } satisfies RuntimeAppDatabasesServiceOptions,
    }
}

type ServiceInstance = InstanceType<typeof RuntimeAppDatabasesService.live>

function run<A, E>(
    h: ReturnType<typeof harness>,
    effect: (service: ServiceInstance) => Effect.Effect<A, E, any>
): Promise<A> {
    const service = new RuntimeAppDatabasesService.live(h.serviceOptions)
    return Effect.runPromise(
        effect(service).pipe(Effect.provide(h.context)) as Effect.Effect<
            A,
            E
        >
    )
}

function runFlip<A, E>(
    h: ReturnType<typeof harness>,
    effect: (service: ServiceInstance) => Effect.Effect<A, E, any>
): Promise<E> {
    const service = new RuntimeAppDatabasesService.live(h.serviceOptions)
    return Effect.runPromise(
        Effect.flip(
            effect(service).pipe(Effect.provide(h.context)) as Effect.Effect<
                A,
                E
            >
        )
    )
}

describe('RuntimeAppDatabasesService list and connection helper', () => {
    it('lists only own bindings without passwords', async () => {
        const h = harness({
            rows: [
                dbRow({
                    publicPort: 15432,
                    publicPortExpiresAt: new Date(NOW.getTime() + 60_000),
                }),
            ],
        })
        const result = await run(h, (service) => service.databasesList(claims))
        expect(result).toEqual({
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            databases: [
                {
                    databaseId: SOURCE_ID,
                    name: 'shop-db',
                    engine: 'postgres',
                    status: 'running',
                    databaseName: 'shop',
                    username: 'app',
                    host: 'db-33333333-shop-db',
                    port: 5432,
                    publicPort: 15432,
                    credentialRef: `managed-database:${SOURCE_ID}`,
                    serviceId: claims.serviceId,
                    projectId: claims.projectId,
                },
            ],
            generatedAt: NOW.toISOString(),
        })
        expect(JSON.stringify(result)).not.toContain('password')
    })

    it('returns an empty list for a foreign project workload', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.databasesList({
                ...claims,
                projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            })
        )
        expect(result.databases).toEqual([])
    })

    it('returns a password-free connection helper for the single own database', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.connectionHelper(claims, {})
        )
        expect(result).toMatchObject({
            databaseId: SOURCE_ID,
            name: 'shop-db',
            engine: 'postgres',
            credentialRef: `managed-database:${SOURCE_ID}`,
            source: 'managed_database_binding',
            generatedAt: NOW.toISOString(),
        })
        expect(result.helper.urlTemplate).toContain('<password>')
        expect(result.helper.engine).toBe('postgres')
        const serialized = JSON.stringify(result)
        expect(serialized).not.toContain(ACTUAL_PASSWORD)
        expect(serialized).not.toContain('"password"')
    })

    it('refuses ambiguous or foreign database selections with typed errors', async () => {
        const none = harness({ rows: [] })
        expect(
            await runFlip(none, (service) =>
                service.connectionHelper(claims, {})
            )
        ).toMatchObject({ statusCode: 404, reason: 'database_not_bound' })

        const multiple = harness({
            rows: [dbRow(), dbRow({ id: SECOND_DB_ID, name: 'second-db' })],
        })
        expect(
            await runFlip(multiple, (service) =>
                service.connectionHelper(claims, {})
            )
        ).toMatchObject({ statusCode: 400, reason: 'database_id_required' })
        expect(
            await runFlip(multiple, (service) =>
                service.connectionHelper(claims, {
                    databaseId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
                })
            )
        ).toMatchObject({ statusCode: 404, reason: 'database_not_found' })

        const storeDown = harness({
            connectionHelperError: new RuntimeConflict({
                reason: 'Failed to read the managed database',
            }),
        })
        expect(
            await runFlip(storeDown, (service) =>
                service.connectionHelper(claims, {})
            )
        ).toMatchObject({
            statusCode: 503,
            reason: 'database_store_unavailable',
        })
    })
})

describe('RuntimeAppDatabasesService credential rotation', () => {
    it('rotates credentials with the workload actor and audits without secrets', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.rotateCredentials(claims, {})
        )
        expect(result).toEqual({
            databaseId: SOURCE_ID,
            engine: 'postgres',
            rotated: true,
            operationId: 'operation-1',
            operationStatus: 'succeeded',
            rotatedAt: NOW.toISOString(),
        })
        expect(h.lifecycleCalls).toEqual([
            { databaseId: SOURCE_ID, actor: claims.sub },
        ])
        expect(h.audits).toHaveLength(1)
        expect(h.audits[0]).toMatchObject({
            action: 'database.rotate_credentials',
            outcome: 'allowed',
            resourceType: 'managed_database',
            resourceId: SOURCE_ID,
            metadata: {
                databaseId: SOURCE_ID,
                operationId: 'operation-1',
            },
        })
        expect(JSON.stringify(result)).not.toContain('password')
        expect(JSON.stringify(h.audits)).not.toContain('password')
    })

    it('refuses redis rotation as engine_unsupported before calling the provider', async () => {
        const h = harness({ rows: [dbRow({ engine: 'redis' })] })
        const error = await runFlip(h, (service) =>
            service.rotateCredentials(claims, {})
        )
        expect(error).toMatchObject({
            statusCode: 412,
            reason: 'engine_unsupported',
        })
        expect(h.lifecycleCalls).toHaveLength(0)
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'engine_unsupported',
        })
    })

    it('maps lifecycle engine/refusal/store errors to typed contract outcomes', async () => {
        const engine = harness({
            rotateImpl: () =>
                Effect.fail(
                    new RuntimeInvalid({
                        reason: 'engine_unsupported: database unsupported',
                    })
                ),
        })
        expect(
            await runFlip(engine, (service) =>
                service.rotateCredentials(claims, {})
            )
        ).toMatchObject({
            statusCode: 412,
            reason: 'engine_unsupported',
        })

        const refused = harness({
            rotateImpl: () =>
                Effect.fail(
                    new RuntimeConflict({
                        reason: 'The postgres password change failed; the engine rejected the command. The stored credential was not changed.',
                    })
                ),
        })
        const refusedError = await runFlip(refused, (service) =>
            service.rotateCredentials(claims, {})
        )
        expect(refusedError).toBeInstanceOf(RuntimeAppG03PreconditionError)
        expect(refusedError).toMatchObject({
            statusCode: 412,
            reason: 'credential_rotation_failed',
        })
        expect((refusedError as Error).message).toContain(
            'engine rejected the command'
        )
        expect(refused.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'credential_rotation_failed',
        })
        expect(JSON.stringify(refusedError)).not.toContain('password')

        const missing = harness({
            rotateImpl: () =>
                Effect.fail(
                    new RuntimeNotFound({
                        reason: 'Managed database was not found',
                    })
                ),
        })
        expect(
            await runFlip(missing, (service) =>
                service.rotateCredentials(claims, {})
            )
        ).toMatchObject({
            statusCode: 404,
            reason: 'database_not_found',
        })

        const provider = harness({
            rotateImpl: () =>
                Effect.fail(new Error(`docker unavailable ${ACTUAL_PASSWORD}`)),
        })
        const providerError = await runFlip(provider, (service) =>
            service.rotateCredentials(claims, {})
        )
        expect(providerError).toMatchObject({
            statusCode: 503,
            reason: 'provider_unavailable',
        })
        expect(JSON.stringify(providerError)).not.toContain(ACTUAL_PASSWORD)
    })

    it('maps provider defects (missing Docker engine) to 503 provider_unavailable', async () => {
        const rotate = harness({
            rotateImpl: () => Effect.die(new Error('missing DockerEngine')),
        })
        const rotateError = await runFlip(rotate, (service) =>
            service.rotateCredentials(claims, {})
        )
        expect(rotateError).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(rotateError).toMatchObject({
            statusCode: 503,
            reason: 'provider_unavailable',
        })

        const branch = harness({
            branchCreateImpl: () =>
                Effect.die(new Error('missing DockerEngine')),
        })
        const branchError = await runFlip(branch, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(branchError).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(branchError).toMatchObject({
            statusCode: 503,
            reason: 'provider_unavailable',
        })
    })

    it('fails when the lifecycle operation did not succeed', async () => {
        const h = harness({
            rotateImpl: () =>
                Effect.succeed({
                    id: 'operation-2',
                    status: 'failed',
                }),
        })
        const error = await runFlip(h, (service) =>
            service.rotateCredentials(claims, {})
        )
        expect(error).toMatchObject({
            statusCode: 412,
            reason: 'credential_rotation_failed',
        })
        expect(h.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            metadata: { databaseId: SOURCE_ID, operationId: 'operation-2' },
        })
    })
})

describe('RuntimeAppDatabasesService branches', () => {
    it('lists only workload-owned branches with expiry-aware usability and no secrets', async () => {
        const expired = new Date(NOW.getTime() - 1000)
        const h = harness({
            branches: [
                branchRow({
                    id: BRANCH_ID,
                    metadata: {
                        owner: OWNER,
                        serviceId: claims.serviceId,
                        deploymentId: claims.deploymentId,
                        password: 'LEAK-ME',
                    },
                }),
                branchRow({
                    id: OTHER_BRANCH_ID,
                    name: 'shop-db-live',
                    expiresAt: expired,
                    metadata: { owner: OWNER },
                }),
                branchRow({
                    id: 'dddddddd-dddd-4ddd-8ddd-dddddddddddd',
                    name: 'shop-db-foreign',
                    metadata: { owner: 'workload:other' },
                }),
                branchRow({
                    id: 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeeee',
                    name: 'shop-db-other-source',
                    sourceDatabaseId: SECOND_DB_ID,
                    metadata: { owner: OWNER },
                }),
            ],
        })
        const result = await run(h, (service) =>
            service.branchesList(claims, {})
        )
        expect(result.sourceDatabaseId).toBe(SOURCE_ID)
        expect(result.branches.map((branch) => branch.id)).toEqual([
            BRANCH_ID,
            OTHER_BRANCH_ID,
        ])
        expect(h.listOwnedCalls[0]?.owner).toBe(OWNER)
        expect(result.branches[0]).toMatchObject({
            id: BRANCH_ID,
            usable: true,
            connection: {
                engine: 'postgres',
                host: 'db-33333333-shop-db',
                port: 5432,
                database: 'br_feature_a',
                username: 'app',
                credentialRef: `managed-database-branch:${BRANCH_ID}`,
            },
            metadata: {
                owner: OWNER,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
            },
        })
        expect(result.branches[0]?.metadata).not.toHaveProperty('password')
        expect(result.branches[1]).toMatchObject({
            id: OTHER_BRANCH_ID,
            usable: false,
            connection: null,
        })
        expect(JSON.stringify(result)).not.toContain('LEAK-ME')
        expect(JSON.stringify(result)).not.toContain('password')
        expect(JSON.stringify(result)).not.toContain(ACTUAL_PASSWORD)
    })

    it('filters branches by status and limit and keeps source ownership checks', async () => {
        const h = harness({
            branches: [
                branchRow({ id: BRANCH_ID, status: 'ready' }),
                branchRow({
                    id: OTHER_BRANCH_ID,
                    status: 'failed',
                    metadata: { owner: OWNER },
                }),
            ],
        })
        const failed = await run(h, (service) =>
            service.branchesList(claims, { status: 'failed' })
        )
        expect(failed.branches.map((branch) => branch.id)).toEqual([
            OTHER_BRANCH_ID,
        ])

        const limited = await run(h, (service) =>
            service.branchesList(claims, { limit: 1 })
        )
        expect(limited.branches).toHaveLength(1)

        const foreignSource = await runFlip(h, (service) =>
            service.branchesList(claims, {
                sourceDatabaseId: 'ffffffff-ffff-4fff-8fff-ffffffffffff',
            })
        )
        expect(foreignSource).toMatchObject({
            statusCode: 404,
            reason: 'database_not_found',
        })

        const multiple = harness({
            rows: [dbRow(), dbRow({ id: SECOND_DB_ID, name: 'second-db' })],
        })
        expect(
            await runFlip(multiple, (service) =>
                service.branchesList(claims, {})
            )
        ).toMatchObject({ statusCode: 400, reason: 'database_id_required' })

        const none = harness({ rows: [] })
        expect(
            await runFlip(none, (service) => service.branchesList(claims, {}))
        ).toMatchObject({ statusCode: 404, reason: 'database_not_found' })
    })

    it('creates an ephemeral branch with owner metadata, default TTL and audit', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(result).toMatchObject({
            id: BRANCH_ID,
            sourceDatabaseId: SOURCE_ID,
            status: 'ready',
            usable: true,
            connection: {
                credentialRef: `managed-database-branch:${BRANCH_ID}`,
            },
        })
        expect(h.branchCreateInputs).toHaveLength(1)
        expect(h.branchCreateInputs[0]).toMatchObject({
            projectId: claims.projectId,
            sourceDatabaseId: SOURCE_ID,
            name: 'feature-a',
            mode: 'live',
            ttlSeconds: 3600,
            createdBy: claims.sub,
            metadata: {
                owner: OWNER,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
            },
        })
        expect(h.audits).toHaveLength(1)
        expect(h.audits[0]).toMatchObject({
            action: 'database.branch.create',
            outcome: 'allowed',
            resourceType: 'database_branch',
            resourceId: BRANCH_ID,
            metadata: {
                branchId: BRANCH_ID,
                sourceDatabaseId: SOURCE_ID,
                ttlSeconds: 3600,
                mode: 'live',
            },
        })
        expect(JSON.stringify(result)).not.toContain('password')
    })

    it('honors explicit TTL and refuses engine/PITR/out-of-bounds requests', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.branchCreate(claims, {
                name: 'feature-b',
                ttlSeconds: 120,
            })
        )
        expect(h.branchCreateInputs[0]).toMatchObject({ ttlSeconds: 120 })
        expect(result.expiresAt).toBe(
            new Date(NOW.getTime() + 120_000).toISOString()
        )

        const redis = harness({ rows: [dbRow({ engine: 'redis' })] })
        const redisError = await runFlip(redis, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(redisError).toMatchObject({
            statusCode: 412,
            reason: 'engine_unsupported',
        })
        expect(redis.branchCreateInputs).toHaveLength(0)
        expect(redis.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'engine_unsupported',
        })

        const pitr = harness()
        const pitrError = await runFlip(pitr, (service) =>
            service.branchCreate(claims, { name: 'feature-a', mode: 'pitr' })
        )
        expect(pitrError).toMatchObject({
            statusCode: 412,
            reason: 'branch_source_unsupported',
        })
        expect(pitr.branchCreateInputs).toHaveLength(0)

        const badTtl = harness()
        const ttlError = await runFlip(badTtl, (service) =>
            service.branchCreate(claims, {
                name: 'feature-a',
                ttlSeconds: 59,
            })
        )
        expect(ttlError).toBeInstanceOf(RuntimeAppG03InvalidArgumentError)
        expect(ttlError).toMatchObject({
            statusCode: 400,
            reason: 'ttl_out_of_bounds',
        })
    })

    it('enforces the per-workload/source branch quota and ignores other owners', async () => {
        const ownFive = Array.from({ length: 5 }, (_, index) =>
            branchRow({
                id: `00000000-0000-4000-8000-00000000000${String(index)}`,
                name: `shop-db-own-${String(index)}`,
                metadata: { owner: OWNER },
            })
        )
        const quota = harness({ branches: ownFive })
        const error = await runFlip(quota, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
        expect(error).toMatchObject({
            statusCode: 429,
            reason: 'quota_exceeded',
        })
        expect(quota.branchCreateInputs).toHaveLength(0)
        expect(quota.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'quota_exceeded',
        })

        const foreignFive = ownFive.map((row, index) =>
            branchRow({
                ...row,
                id: `00000000-0000-4000-8000-00000000001${String(index)}`,
                metadata: { owner: 'workload:other' },
            })
        )
        const allowed = harness({ branches: foreignFive })
        const created = await run(allowed, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(created.id).toBe(BRANCH_ID)
        expect(allowed.branchCreateInputs).toHaveLength(1)
    })

    it('requires a clone to be an own branch on the same source', async () => {
        const h = harness({
            branches: [
                branchRow({ id: BRANCH_ID }),
                branchRow({
                    id: CLONE_ID,
                    projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    metadata: { owner: OWNER },
                }),
            ],
        })
        const created = await run(h, (service) =>
            service.branchCreate(claims, {
                name: 'feature-clone',
                cloneOfBranchId: BRANCH_ID,
            })
        )
        expect(h.branchCreateInputs[0]).toMatchObject({
            cloneOfBranchId: BRANCH_ID,
        })
        expect(created.metadata).toMatchObject({
            owner: OWNER,
            cloneOfBranchId: BRANCH_ID,
        })

        const foreignClone = await runFlip(h, (service) =>
            service.branchCreate(claims, {
                name: 'feature-clone-2',
                cloneOfBranchId: CLONE_ID,
            })
        )
        expect(foreignClone).toMatchObject({
            statusCode: 404,
            reason: 'branch_not_found',
        })

        const foreignOwner = harness({
            branches: [
                branchRow({
                    id: CLONE_ID,
                    metadata: { owner: 'workload:other' },
                }),
            ],
        })
        expect(
            await runFlip(foreignOwner, (service) =>
                service.branchCreate(claims, {
                    name: 'feature-clone',
                    cloneOfBranchId: CLONE_ID,
                })
            )
        ).toMatchObject({ statusCode: 404, reason: 'branch_not_found' })
    })

    it('maps branch provider/store refusals and preserves failed restore views honestly', async () => {
        const conflictQuota = harness({
            branchCreateImpl: () =>
                Effect.fail(
                    new RuntimeConflict({
                        reason: 'branch_limit_reached: This source already has 10 branches',
                    })
                ),
        })
        expect(
            await runFlip(conflictQuota, (service) =>
                service.branchCreate(claims, { name: 'feature-a' })
            )
        ).toMatchObject({
            statusCode: 429,
            reason: 'quota_exceeded',
        })

        const conflictName = harness({
            branchCreateImpl: () =>
                Effect.fail(
                    new RuntimeConflict({
                        reason: 'name_conflict: Branch already exists',
                    })
                ),
        })
        expect(
            await runFlip(conflictName, (service) =>
                service.branchCreate(claims, { name: 'feature-a' })
            )
        ).toMatchObject({
            statusCode: 409,
            reason: 'name_conflict',
        })

        const providerDown = harness({
            branchCreateImpl: () =>
                Effect.fail(new Error('docker daemon unavailable')),
        })
        const providerError = await runFlip(providerDown, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(providerError).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(providerError).toMatchObject({
            statusCode: 503,
            reason: 'provider_unavailable',
        })
        expect(providerDown.audits.at(-1)).toMatchObject({
            outcome: 'failed',
            reason: 'provider_unavailable',
        })

        const failedView = harness({
            branchCreateImpl: () =>
                Effect.succeed({
                    id: BRANCH_ID,
                    projectId: claims.projectId,
                    sourceDatabaseId: SOURCE_ID,
                    name: 'shop-db-feature-a',
                    databaseName: 'br_feature_a',
                    engine: 'postgres',
                    mode: 'live',
                    status: 'failed',
                    usable: false,
                    expiresAt: new Date(NOW.getTime() + 3600_000),
                    createdBy: claims.sub,
                    lastError: 'The restore command failed',
                    metadata: { owner: OWNER },
                    connection: null,
                    createdAt: NOW,
                    updatedAt: NOW,
                }),
        })
        const failed = await run(failedView, (service) =>
            service.branchCreate(claims, { name: 'feature-a' })
        )
        expect(failed).toMatchObject({
            status: 'failed',
            usable: false,
            connection: null,
            lastError: 'The restore command failed',
        })
    })

    it('deletes only a workload-owned branch on an own source and audits', async () => {
        const h = harness()
        const result = await run(h, (service) =>
            service.branchDelete(claims, BRANCH_ID)
        )
        expect(result).toEqual({
            deleted: true,
            branchId: BRANCH_ID,
            message: 'Branch "shop-db-feature-a" deleted',
        })
        expect(h.branchRemoved).toEqual([BRANCH_ID])
        expect(h.audits).toHaveLength(1)
        expect(h.audits[0]).toMatchObject({
            action: 'database.branch.delete',
            outcome: 'allowed',
            metadata: { branchId: BRANCH_ID },
        })
    })

    it('hides missing, deleted, foreign-owner and foreign-source branches', async () => {
        for (const branches of [
            [],
            [branchRow({ deletedAt: NOW })],
            [branchRow({ metadata: { owner: 'workload:other' } })],
            [
                branchRow({
                    projectId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                }),
            ],
        ]) {
            const h = harness({ branches })
            const error = await runFlip(h, (service) =>
                service.branchDelete(claims, BRANCH_ID)
            )
            expect(error).toBeInstanceOf(RuntimeAppG03NotFoundError)
            expect(error).toMatchObject({
                statusCode: 404,
                reason: 'branch_not_found',
            })
            expect(h.branchRemoved).toHaveLength(0)
            expect(h.audits.at(-1)).toMatchObject({
                outcome: 'failed',
                reason: 'branch_not_found',
            })
        }
    })

    it('maps delete conflicts and provider/store unavailability', async () => {
        const notReady = harness({
            branchRemoveImpl: () =>
                Effect.fail(
                    new RuntimeConflict({
                        reason: 'Branch "shop-db-feature-a" is still restoring; wait for the restore to finish or fail before deleting it',
                    })
                ),
        })
        expect(
            await runFlip(notReady, (service) =>
                service.branchDelete(claims, BRANCH_ID)
            )
        ).toMatchObject({
            statusCode: 412,
            reason: 'branch_not_ready',
        })

        const provider = harness({
            branchRemoveImpl: () =>
                Effect.fail(
                    new RuntimeConflict({
                        reason: 'provider_unavailable: docker exec failed',
                    })
                ),
        })
        expect(
            await runFlip(provider, (service) =>
                service.branchDelete(claims, BRANCH_ID)
            )
        ).toMatchObject({
            statusCode: 503,
            reason: 'provider_unavailable',
        })

        const store = harness({ findByIdFails: true })
        expect(
            await runFlip(store, (service) =>
                service.branchDelete(claims, BRANCH_ID)
            )
        ).toMatchObject({
            statusCode: 503,
            reason: 'database_store_unavailable',
        })
    })

    it('delegates workload TTL expiry cleanup to the branch service', async () => {
        const h = harness()
        const later = new Date(NOW.getTime() + 7200_000)
        const result = await run(h, (service) =>
            service.expireWorkloadBranches(claims, { now: later })
        )
        expect(result).toEqual({
            sourceDatabaseId: SOURCE_ID,
            checked: 1,
            expired: 1,
            failed: 0,
        })
        expect(h.expireCalls).toEqual([
            { now: later, sourceDatabaseId: SOURCE_ID },
        ])
    })
})
