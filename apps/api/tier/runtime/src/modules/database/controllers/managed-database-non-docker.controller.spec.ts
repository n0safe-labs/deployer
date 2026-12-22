import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'
import { ProjectAccessService } from '@deployer/shared/core/modules/project/services/project-access.service'
import { runWithTenant } from '@deployer/shared/core/modules/tenant/tenant-context'

import {
    ManagedDatabaseNotFoundError,
    ManagedDatabaseRuntimeIdempotencyConflictError,
    ManagedDatabaseRuntimeStoreError,
    ManagedDatabaseRuntimeValidationError,
} from '../services/managed-database-non-docker/managed-database-non-docker.errors'
import { ManagedDatabaseNonDockerSourcePort } from '../services/managed-database-non-docker/managed-database-non-docker.repository'
import { ManagedDatabaseNonDockerLifecycleService } from '../services/managed-database-non-docker/managed-database-non-docker.service'

import { ManagedDatabaseNonDockerController } from './managed-database-non-docker.controller'

const ORG_ID = '44444444-4444-4444-8444-444444444444'
const OTHER_ORG = '99999999-9999-4999-8999-999999999999'
const DB_ID = '66666666-6666-4666-8666-666666666666'
const PROJECT_ID = '33333333-3333-4333-8333-333333333333'
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const NOW = new Date('2026-01-05T00:00:00.000Z')

const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const database = {
    id: DB_ID,
    organizationId: ORG_ID,
    projectId: PROJECT_ID,
    serviceId: SERVICE_ID,
    name: 'shop-db',
    engine: 'postgres' as const,
    image: 'postgres:16-alpine',
    port: 5432,
    databaseName: 'shop',
    username: 'app',
    password: 'SUPER-SECRET',
    status: 'running',
    volumeName: 'deployer-db-1111111111111111',
    metadata: null,
}

function operation(
    overrides: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        organizationId: ORG_ID,
        managedDatabaseId: DB_ID,
        provider: 'kubernetes',
        operation: 'provision',
        status: 'succeeded',
        idempotencyKey: 'key-1',
        requestHash: 'a'.repeat(64),
        externalName: 'deployer-db-6666666666664666',
        externalUid: 'uid-1',
        refusalCode: null,
        dependency: null,
        manualPath: null,
        error: null,
        result: {},
        startedAt: NOW,
        finishedAt: NOW,
        createdAt: NOW,
        ...overrides,
    }
}

function resource(
    overrides: Record<string, unknown> = {}
): Record<string, unknown> {
    return {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        organizationId: ORG_ID,
        managedDatabaseId: DB_ID,
        provider: 'kubernetes',
        status: 'active',
        clusterId: null,
        namespace: 'default',
        externalName: 'deployer-db-6666666666664666',
        externalUid: 'uid-1',
        externalGeneration: 1,
        externalVolumeName: 'deployer-db-6666666666664666-data',
        specHash: 'a'.repeat(64),
        revision: 1,
        refusalCode: null,
        dependency: null,
        manualPath: null,
        error: null,
        lastOperationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
        metadata: {},
        createdAt: NOW,
        updatedAt: NOW,
        ...overrides,
    }
}

function outcome(
    operationOverrides: Record<string, unknown> = {},
    resourceOverrides: Record<string, unknown> = {}
) {
    return {
        operation: operation(operationOverrides),
        resource: resource(resourceOverrides),
    }
}

function fakeService(overrides: Record<string, unknown> = {}) {
    const succeed = () => Effect.succeed(outcome())
    return {
        provision: vi.fn(succeed),
        update: vi.fn(succeed),
        delete: vi.fn(succeed),
        reconcile: vi.fn(succeed),
        status: vi.fn(succeed),
        getResources: vi.fn(() => Effect.succeed([resource()])),
        ...overrides,
    }
}

function fakeSource(
    overrides: {
        readonly tenantOrgId?: string
        readonly fail?: string
    } = {}
) {
    return {
        resolve: vi.fn(
            (input: {
                readonly organizationId: string
                readonly managedDatabaseId: string
            }) =>
                overrides.fail === undefined
                    ? Effect.succeed(
                          input.organizationId ===
                              (overrides.tenantOrgId ?? ORG_ID) &&
                              input.managedDatabaseId === DB_ID
                              ? database
                              : null
                      )
                    : Effect.fail(new Error(overrides.fail))
        ),
    }
}

function fakeAccess() {
    return {
        assertProjectAccess: vi.fn(() =>
            Effect.succeed({
                id: PROJECT_ID,
                ownerId: 'owner-1',
                archivedAt: null,
            })
        ),
    }
}

const controller = new ManagedDatabaseNonDockerController()

async function call<T>(
    implementation: unknown,
    input: unknown,
    options: {
        readonly service?: ReturnType<typeof fakeService>
        readonly source?: ReturnType<typeof fakeSource>
        readonly access?: ReturnType<typeof fakeAccess>
        readonly tenant?: string
        readonly role?: string
        readonly headers?: Record<string, string>
    } = {}
) {
    const context = Context.empty().pipe(
        Context.add(AccessPolicy, policy as never),
        Context.add(
            CurrentActor,
            Actor.user('owner-1', options.role ?? 'user', 's1')
        ),
        Context.add(
            ManagedDatabaseNonDockerLifecycleService,
            (options.service ?? fakeService()) as never
        ),
        Context.add(
            ManagedDatabaseNonDockerSourcePort,
            (options.source ?? fakeSource()) as never
        ),
        Context.add(
            ProjectAccessService,
            (options.access ?? fakeAccess()) as never
        )
    )
    return runWithTenant(options.tenant ?? ORG_ID, () =>
        callProcedure<T>(implementation, input, {
            auth: {
                isLoggedIn: true,
                session: { id: 's1' },
                user: { id: 'owner-1', role: options.role ?? 'user' },
            },
            request: { headers: options.headers ?? {} },
            ...effectContext(context),
        })
    )
}

describe('runtime ManagedDatabaseNonDockerController', () => {
    beforeEach(() => vi.clearAllMocks())

    it('forwards provision with header fallback key, tenant from context and project manage access', async () => {
        const service = fakeService()
        const source = fakeSource()
        const access = fakeAccess()
        await call(
            controller.provision(),
            {
                params: { id: DB_ID },
                body: {
                    provider: 'kubernetes',
                    clusterId: 'cluster-1',
                    namespace: 'prod',
                },
            },
            {
                service,
                source,
                access,
                headers: { 'idempotency-key': 'hdr-1' },
            }
        )
        expect(source.resolve).toHaveBeenCalledWith({
            organizationId: ORG_ID,
            managedDatabaseId: DB_ID,
        })
        expect(access.assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'owner-1',
            ['owner', 'maintainer']
        )
        expect(service.provision).toHaveBeenCalledWith({
            organizationId: ORG_ID,
            managedDatabaseId: DB_ID,
            provider: 'kubernetes',
            clusterId: 'cluster-1',
            namespace: 'prod',
            idempotencyKey: 'hdr-1',
        })
    })

    it('prefers the body idempotency key and rejects a request with no key', async () => {
        const service = fakeService()
        await call(
            controller.update(),
            {
                params: { id: DB_ID },
                body: {
                    provider: 'nomad',
                    idempotencyKey: 'body-1',
                },
            },
            {
                service,
                headers: { 'idempotency-key': 'hdr-1' },
            }
        )
        expect(service.update).toHaveBeenCalledWith(
            expect.objectContaining({ idempotencyKey: 'body-1' })
        )

        const missing = fakeService()
        await expect(
            call(
                controller.reconcile(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'kubernetes' },
                },
                { service: missing }
            )
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            data: { statusCode: 400 },
        })
        expect(missing.reconcile).not.toHaveBeenCalled()
    })

    it('negative cross-tenant: a database outside the active request organization is NOT_FOUND', async () => {
        const service = fakeService()
        const access = fakeAccess()
        const source = fakeSource()
        await expect(
            call(
                controller.provision(),
                {
                    params: { id: DB_ID },
                    body: {
                        provider: 'kubernetes',
                        idempotencyKey: 'cross-tenant-1',
                    },
                },
                { service, source, access, tenant: OTHER_ORG }
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404 },
        })
        expect(source.resolve).toHaveBeenCalledWith({
            organizationId: OTHER_ORG,
            managedDatabaseId: DB_ID,
        })
        expect(access.assertProjectAccess).not.toHaveBeenCalled()
        expect(service.provision).not.toHaveBeenCalled()
    })

    it('maps Kubernetes and Nomad dependency refusals to typed dependency_missing errors', async () => {
        const service = fakeService({
            provision: vi.fn(() =>
                Effect.succeed(
                    outcome(
                        {
                            status: 'refused',
                            refusalCode: 'managed_db_runtime_unavailable',
                            dependency: 'KUBERNETES_TOKEN',
                            manualPath: 'kubectl apply manually',
                            error: 'Kubernetes token missing',
                        },
                        {
                            status: 'refused',
                            refusalCode: 'managed_db_runtime_unavailable',
                            dependency: 'KUBERNETES_TOKEN',
                            manualPath: 'kubectl apply manually',
                            error: 'Kubernetes token missing',
                        }
                    )
                )
            ),
            update: vi.fn(() =>
                Effect.succeed(
                    outcome(
                        {
                            provider: 'nomad',
                            operation: 'update',
                            status: 'refused',
                            refusalCode: 'managed_db_runtime_unavailable',
                            dependency: 'NOMAD_TOKEN',
                            manualPath: 'Set NOMAD_TOKEN and retry',
                            error: 'Nomad token missing',
                        },
                        {
                            provider: 'nomad',
                            status: 'refused',
                            refusalCode: 'managed_db_runtime_unavailable',
                            dependency: 'NOMAD_TOKEN',
                            manualPath: 'Set NOMAD_TOKEN and retry',
                            error: 'Nomad token missing',
                        }
                    )
                )
            ),
        })
        await expect(
            call(
                controller.provision(),
                {
                    params: { id: DB_ID },
                    body: {
                        provider: 'kubernetes',
                        idempotencyKey: 'k8s-1',
                    },
                },
                { service }
            )
        ).rejects.toMatchObject({
            code: 'MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING',
            data: {
                code: 'dependency_missing',
                dependency: 'KUBERNETES_TOKEN',
                manualPath: 'kubectl apply manually',
                reason: 'Kubernetes token missing',
            },
        })
        await expect(
            call(
                controller.update(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'nomad', idempotencyKey: 'nomad-1' },
                },
                { service }
            )
        ).rejects.toMatchObject({
            code: 'MANAGED_DATABASE_RUNTIME_DEPENDENCY_MISSING',
            data: {
                code: 'dependency_missing',
                dependency: 'NOMAD_TOKEN',
                manualPath: 'Set NOMAD_TOKEN and retry',
                reason: 'Nomad token missing',
            },
        })
    })

    it('maps ownership refusals to typed refused errors', async () => {
        const service = fakeService({
            reconcile: vi.fn(() =>
                Effect.succeed(
                    outcome(
                        {
                            operation: 'reconcile',
                            status: 'refused',
                            refusalCode: 'ownership_conflict',
                            error: 'existing job is not owned',
                        },
                        {
                            status: 'refused',
                            refusalCode: 'ownership_conflict',
                            error: 'existing job is not owned',
                        }
                    )
                )
            ),
        })
        await expect(
            call(
                controller.reconcile(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'nomad', idempotencyKey: 'reconcile-1' },
                },
                { service }
            )
        ).rejects.toMatchObject({
            code: 'MANAGED_DATABASE_RUNTIME_REFUSED',
            data: {
                code: 'ownership_conflict',
                reason: 'existing job is not owned',
                dependency: null,
                manualPath: null,
            },
        })
    })

    it('maps idempotency conflict, validation, not found and store failures', async () => {
        const conflict = fakeService({
            provision: vi.fn(() =>
                Effect.fail(
                    new ManagedDatabaseRuntimeIdempotencyConflictError(
                        'provision',
                        'key-1'
                    )
                )
            ),
        })
        await expect(
            call(
                controller.provision(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'kubernetes', idempotencyKey: 'key-1' },
                },
                { service: conflict }
            )
        ).rejects.toMatchObject({
            code: 'MANAGED_DATABASE_RUNTIME_IDEMPOTENCY_CONFLICT',
            data: {
                code: 'idempotency_conflict',
                operation: 'provision',
                idempotencyKey: 'key-1',
            },
        })

        const validation = fakeService({
            update: vi.fn(() =>
                Effect.fail(
                    new ManagedDatabaseRuntimeValidationError(
                        'invalid_provider',
                        'provider must be kubernetes or nomad'
                    )
                )
            ),
        })
        await expect(
            call(
                controller.update(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'kubernetes', idempotencyKey: 'key-2' },
                },
                { service: validation }
            )
        ).rejects.toMatchObject({
            code: 'BAD_REQUEST',
            data: { statusCode: 400 },
        })

        const missing = fakeService({
            reconcile: vi.fn(() =>
                Effect.fail(new ManagedDatabaseNotFoundError())
            ),
        })
        await expect(
            call(
                controller.reconcile(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'kubernetes', idempotencyKey: 'key-3' },
                },
                { service: missing }
            )
        ).rejects.toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404 },
        })

        const store = fakeService({
            delete: vi.fn(() =>
                Effect.fail(new ManagedDatabaseRuntimeStoreError())
            ),
        })
        await expect(
            call(
                controller.nonDockerDelete(),
                {
                    params: { id: DB_ID },
                    body: { provider: 'kubernetes', idempotencyKey: 'key-4' },
                },
                { service: store }
            )
        ).rejects.toMatchObject({
            code: 'MANAGED_DATABASE_RUNTIME_STORE_UNAVAILABLE',
            data: { code: 'store_unavailable' },
        })
    })

    it('status uses query key, read roles and the provider preference', async () => {
        const service = fakeService()
        const access = fakeAccess()
        await call(
            controller.status(),
            {
                params: { id: DB_ID },
                query: {
                    provider: 'nomad',
                    namespace: 'prod',
                    idempotencyKey: 'status-1',
                },
            },
            { service, access }
        )
        expect(access.assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'owner-1',
            ['owner', 'maintainer', 'deployer', 'member']
        )
        expect(service.status).toHaveBeenCalledWith({
            organizationId: ORG_ID,
            managedDatabaseId: DB_ID,
            provider: 'nomad',
            namespace: 'prod',
            idempotencyKey: 'status-1',
        })
    })

    it('getResources requires operator for unfiltered tenant list and project read access when filtered', async () => {
        const service = fakeService()
        const access = fakeAccess()
        await expect(
            call(
                controller.nonDockerResources(),
                { query: {} },
                { service, access }
            )
        ).rejects.toMatchObject({
            code: 'FORBIDDEN',
            data: { statusCode: 403 },
        })
        expect(service.getResources).not.toHaveBeenCalled()

        await call(
            controller.nonDockerResources(),
            { query: {} },
            { service, role: 'operator' }
        )
        expect(service.getResources).toHaveBeenCalledWith({
            organizationId: ORG_ID,
        })

        await call(
            controller.nonDockerResources(),
            { query: { managedDatabaseId: DB_ID } },
            { service, access }
        )
        expect(access.assertProjectAccess).toHaveBeenCalledWith(
            PROJECT_ID,
            'owner-1',
            ['owner', 'maintainer', 'deployer', 'member']
        )
        expect(service.getResources).toHaveBeenLastCalledWith({
            organizationId: ORG_ID,
            managedDatabaseId: DB_ID,
        })
    })
})
