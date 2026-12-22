import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import {
    WORKLOAD_ASSERTION_HEADER,
    signWorkloadAssertion,
    type WorkloadAssertionInput,
} from '@deployer/runtime-app-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'

import { RuntimeConflict } from '../../core/runtime.errors'
import { ManagedDatabaseService } from '../database/services/managed-database/managed-database.service'
import { ManagedDatabaseLifecycleService } from '../database/services/managed-database-lifecycle/managed-database-lifecycle.service'
import { DatabaseBranchStore } from '../deployment/database/repositories/database-branch.repository'
import { DatabaseBranchService } from '../deployment/database/services/database-branch.service'

import { RuntimeAppDatabasesController } from './runtime-app.databases.controller'
import { RuntimeAppDatabasesService } from './runtime-app.databases.service'
import {
    RuntimeAppG03Repository,
    type RuntimeAppG03RepositoryShape,
} from './runtime-app.g03.repository'

import type { WorkloadManagedDatabaseRow } from './runtime-app.g03.rules'

const SECRET = 'test-platform-secret'
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const NOW = new Date('2026-01-05T00:00:00.000Z')
const TRACEPARENT = '00-4bf92f3577b34da6a3ce929d0e0e4736-00f067aa0ba902b7-01'
const SOURCE_ID = '66666666-6666-4666-8666-666666666666'
const BRANCH_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa'
const OWNER =
    'workload:11111111-1111-4111-8111-111111111111:22222222-2222-4222-8222-222222222222'

const baseInput: WorkloadAssertionInput = {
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
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: TRACEPARENT,
}

function token(overrides: Partial<WorkloadAssertionInput> = {}): string {
    return signWorkloadAssertion(
        SECRET,
        { ...baseInput, ...overrides },
        NOW_SECONDS
    )
}

function dbRow(
    overrides: Partial<WorkloadManagedDatabaseRow> = {}
): WorkloadManagedDatabaseRow {
    return {
        id: SOURCE_ID,
        projectId: baseInput.projectId,
        serviceId: baseInput.serviceId,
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

function branchRow(): Record<string, unknown> {
    return {
        id: BRANCH_ID,
        projectId: baseInput.projectId,
        sourceDatabaseId: SOURCE_ID,
        name: 'shop-db-feature-a',
        databaseName: 'br_feature_a',
        engine: 'postgres',
        mode: 'live',
        status: 'ready',
        expiresAt: new Date(NOW.getTime() + 3600_000),
        createdBy: baseInput.sub,
        lastError: null,
        metadata: {
            owner: OWNER,
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
        },
        createdAt: new Date(NOW.getTime() - 60_000),
        updatedAt: new Date(NOW.getTime() - 30_000),
        deletedAt: null,
    }
}

function makeContext(options: {
    token?: string
    rows?: WorkloadManagedDatabaseRow[]
    branches?: Record<string, unknown>[]
    rotateImpl?: () => Effect.Effect<unknown, unknown>
    branchCreateImpl?: () => Effect.Effect<unknown, unknown>
}) {
    const audits: unknown[] = []
    const rows = options.rows ?? [dbRow()]
    const branches = options.branches ?? [branchRow()]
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
        managedDatabasesForWorkload: (claims) =>
            Promise.resolve(
                rows.filter(
                    (row) =>
                        row.projectId === claims.projectId &&
                        row.serviceId === claims.serviceId
                )
            ),
    }
    const view = (row: Record<string, unknown>) => ({
        ...row,
        usable: true,
        connection: {
            engine: 'postgres',
            host: 'db-33333333-shop-db',
            port: 5432,
            database: String(row.databaseName),
            username: 'app',
        },
    })
    const managedDatabases = {
        connectionHelper: vi.fn(() =>
            Effect.succeed({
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
            })
        ),
    }
    const lifecycle = {
        rotateCredentials: vi.fn(() =>
            options.rotateImpl !== undefined
                ? options.rotateImpl()
                : Effect.succeed({
                      id: 'operation-1',
                      status: 'succeeded',
                  })
        ),
    }
    const store = {
        listOwnedBy: vi.fn((owner: string) =>
            Effect.succeed(
                branches.filter(
                    (row) =>
                        (row.metadata as Record<string, unknown>).owner ===
                            owner && row.deletedAt === null
                )
            )
        ),
        findById: vi.fn((branchId: string) =>
            Effect.succeed(branches.find((row) => row.id === branchId) ?? null)
        ),
    }
    const branchService = {
        get: vi.fn((branchId: string) => {
            const row = branches.find((candidate) => candidate.id === branchId)
            if (row === undefined) {
                return Effect.fail(new Error('not found'))
            }
            return Effect.succeed(view(row))
        }),
        create: vi.fn(() =>
            options.branchCreateImpl !== undefined
                ? options.branchCreateImpl()
                : Effect.succeed(
                      view({
                          ...branchRow(),
                          createdAt: NOW,
                          updatedAt: NOW,
                          expiresAt: new Date(NOW.getTime() + 3600_000),
                      })
                  )
        ),
        remove: vi.fn((branchId: string) =>
            Effect.succeed({
                success: true as const,
                id: branchId,
                message: 'Branch deleted',
            })
        ),
        expireDue: vi.fn(() =>
            Effect.succeed({
                sourceDatabaseId: SOURCE_ID,
                checked: 0,
                expired: 0,
                failed: 0,
            })
        ),
    }
    const headers = new Headers()
    if (options.token !== undefined) {
        headers.set(WORKLOAD_ASSERTION_HEADER, options.token)
    }
    return {
        audits,
        branchService,
        lifecycle,
        context: {
            request: new Request(
                'http://svc-runtime.test/app/v1/runtime/databases',
                { headers }
            ),
            ...effectContext(
                Context.empty().pipe(
                    Context.add(PlatformSecret, {
                        get: () => Effect.succeed(SECRET),
                        accepted: () => Effect.succeed([SECRET]),
                    }),
                    Context.add(RuntimeAppG03Repository, repository),
                    Context.add(
                        RuntimeAppDatabasesService,
                        new RuntimeAppDatabasesService.live({
                            now: () => NOW,
                        })
                    ),
                    Context.add(
                        ManagedDatabaseService,
                        managedDatabases as never
                    ),
                    Context.add(
                        ManagedDatabaseLifecycleService,
                        lifecycle as never
                    ),
                    Context.add(DatabaseBranchService, branchService as never),
                    Context.add(DatabaseBranchStore, store as never)
                )
            ),
        },
    }
}

const controller = new RuntimeAppDatabasesController()

describe('RuntimeAppDatabasesController', () => {
    it('serves databases list and connection helper with database.read and scope enforcement', async () => {
        const { context } = makeContext({ token: token() })
        const list = await callProcedure<unknown>(
            controller.databases(),
            {},
            context
        )
        expect(list).toMatchObject({
            serviceId: baseInput.serviceId,
            databases: [
                {
                    databaseId: SOURCE_ID,
                    name: 'shop-db',
                    credentialRef: `managed-database:${SOURCE_ID}`,
                },
            ],
        })

        const helper = await callProcedure<unknown>(
            controller.databaseConnectionHelper(),
            { query: {} },
            context
        )
        expect(helper).toMatchObject({
            databaseId: SOURCE_ID,
            source: 'managed_database_binding',
            credentialRef: `managed-database:${SOURCE_ID}`,
        })
        expect(JSON.stringify(helper)).not.toContain('"password"')

        const missing = await callProcedure(
            controller.databases(),
            {},
            makeContext({}).context
        ).catch((error: unknown) => error)
        expect(missing).toMatchObject({
            code: 'UNAUTHENTICATED',
            data: { statusCode: 401 },
        })
        const missingScope = await callProcedure(
            controller.databases(),
            {},
            makeContext({
                token: token({ scopes: ['database.write'] }),
            }).context
        ).catch((error: unknown) => error)
        expect(missingScope).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: {
                statusCode: 403,
                details: { reason: 'scope_missing' },
            },
        })
        expect(JSON.stringify(missingScope)).toContain('database.read')
    })

    it('requires database.write on rotate and branch mutations', async () => {
        const readOnly = makeContext({
            token: token({ scopes: ['database.read'] }),
        })
        await expect(
            callProcedure(
                controller.databaseRotateCredentials(),
                {},
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { details: { reason: 'scope_missing' } },
        })
        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'feature-a' },
                readOnly.context
            )
        ).rejects.toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { details: { reason: 'scope_missing' } },
        })

        const full = makeContext({ token: token() })
        const rotated = await callProcedure<unknown>(
            controller.databaseRotateCredentials(),
            {},
            full.context
        )
        expect(rotated).toMatchObject({
            databaseId: SOURCE_ID,
            engine: 'postgres',
            rotated: true,
            operationId: 'operation-1',
            operationStatus: 'succeeded',
        })
        const created = await callProcedure<unknown>(
            controller.databaseBranchCreate(),
            { name: 'feature-a' },
            full.context
        )
        expect(created).toMatchObject({
            id: BRANCH_ID,
            sourceDatabaseId: SOURCE_ID,
            usable: true,
        })
        const deleted = await callProcedure<unknown>(
            controller.databaseBranchDelete(),
            { params: { branchId: BRANCH_ID } },
            full.context
        )
        expect(deleted).toEqual({
            deleted: true,
            branchId: BRANCH_ID,
            message: 'Branch deleted',
        })
    })

    it('lists workload branches via database.read and filters the source', async () => {
        const { context } = makeContext({ token: token() })
        const listed = await callProcedure<unknown>(
            controller.databaseBranchesList(),
            { query: {} },
            context
        )
        expect(listed).toMatchObject({
            serviceId: baseInput.serviceId,
            deploymentId: baseInput.deploymentId,
            sourceDatabaseId: SOURCE_ID,
            branches: [
                {
                    id: BRANCH_ID,
                    usable: true,
                    connection: {
                        credentialRef: `managed-database-branch:${BRANCH_ID}`,
                    },
                },
            ],
        })
    })

    it('maps typed errors with canonical payload, requestId and traceparent', async () => {
        const engine = makeContext({
            token: token(),
            rows: [dbRow({ engine: 'redis' })],
        })
        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'feature-a' },
                engine.context
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                code: 'FAILED_PRECONDITION',
                reason: 'engine_unsupported',
                requestId: 'req_1',
                details: {
                    reason: 'engine_unsupported',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const noDb = makeContext({ token: token(), rows: [] })
        await expect(
            callProcedure(
                controller.databaseConnectionHelper(),
                { query: {} },
                noDb.context
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                code: 'NOT_FOUND',
                reason: 'database_not_bound',
                requestId: 'req_1',
                details: {
                    reason: 'database_not_bound',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const rotateRefused = makeContext({
            token: token(),
            rotateImpl: () =>
                Effect.fail(
                    new RuntimeConflict({
                        reason: 'The postgres password change failed; the engine rejected the command. The stored credential was not changed.',
                    })
                ),
        })
        await expect(
            callProcedure(
                controller.databaseRotateCredentials(),
                {},
                rotateRefused.context
            )
        ).rejects.toMatchObject({
            code: 'FAILED_PRECONDITION',
            data: {
                statusCode: 412,
                reason: 'credential_rotation_failed',
                details: {
                    reason: 'credential_rotation_failed',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const unknownBranch = makeContext({
            token: token(),
            branches: [],
        })
        await expect(
            callProcedure(
                controller.databaseBranchDelete(),
                { params: { branchId: BRANCH_ID } },
                unknownBranch.context
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: {
                statusCode: 404,
                reason: 'branch_not_found',
            },
        })

        // Fill the workload quota with five own branches.
        const quotaRows = [branchRow()]
        const quotaContext = makeContext({
            token: token(),
            branches: Array.from({ length: 5 }, (_, index) => ({
                ...quotaRows[0],
                id: `00000000-0000-4000-8000-00000000000${String(index)}`,
            })),
        })
        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'feature-a' },
                quotaContext.context
            )
        ).rejects.toMatchObject({
            code: 'RESOURCE_EXHAUSTED',
            data: {
                statusCode: 429,
                code: 'RESOURCE_EXHAUSTED',
                reason: 'quota_exceeded',
                requestId: 'req_1',
                details: {
                    reason: 'quota_exceeded',
                    traceparent: TRACEPARENT,
                },
            },
        })

        const provider = makeContext({
            token: token(),
            branchCreateImpl: () =>
                Effect.fail(new Error('docker daemon unavailable')),
        })
        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'feature-a' },
                provider.context
            )
        ).rejects.toMatchObject({
            code: 'UNAVAILABLE',
            data: {
                statusCode: 503,
                code: 'UNAVAILABLE',
                reason: 'provider_unavailable',
                details: {
                    reason: 'provider_unavailable',
                    traceparent: TRACEPARENT,
                },
            },
        })
    })

    it('rejects invalid branch TTL and unknown body fields at the contract boundary', async () => {
        const { context } = makeContext({ token: token() })
        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'feature-a', ttlSeconds: 59 },
                context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        await expect(
            callProcedure(
                controller.databaseBranchCreate(),
                { name: 'feature-a', password: 'nope' },
                context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
        await expect(
            callProcedure(
                controller.databaseRotateCredentials(),
                { databaseId: 'not-a-uuid' },
                context
            )
        ).rejects.toMatchObject({ code: 'BAD_REQUEST' })
    })
})
