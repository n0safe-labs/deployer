import '@orpc/effect/extensions/effect'

import { Context, Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { Actor, CurrentActor } from '@n0safe-labs/effect-core'

import { AccessPolicy } from '@deployer/nest-effect'
import { effectContext } from '@deployer/nest-effect/testing'
import { callProcedure } from '@deployer/orpc-utils/testing'

import {
    FleetService,
    type FleetServiceShape,
} from '../services/fleet/fleet.service'
import {
    NodeLifecycleService,
    type NodeLifecycleServiceShape,
} from '../services/node-lifecycle/node-lifecycle.service'

import { FleetController } from './fleet.controller'

/**
 * `requireAuth` is stubbed — a real session lookup needs the whole auth stack — while
 * `requirePlatformRole` is the REAL middleware, so the refusal this spec asserts is the one
 * production runs (CLUSTER-081).
 */
const auth = vi.hoisted(() => ({ requireAuth: vi.fn() }))

vi.mock(
    '@deployer/shared/core/modules/auth/orpc/middlewares',
    async (importOriginal) => {
        const actual =
            await importOriginal<
                typeof import('@deployer/shared/core/modules/auth/orpc/middlewares')
            >()
        const { os } = await import('@orpc/server')
        auth.requireAuth.mockImplementation(() =>
            os.$context().middleware(({ next }) => next())
        )
        return { ...actual, requireAuth: auth.requireAuth }
    }
)

const allocation = {
    id: '00000000-0000-4000-8000-000000000001',
    serverNodeId: 'node-1',
    serverUrl: null,
    allocationMode: 'shared_slice',
    cpuMillicores: 1000,
    memoryMb: 2048,
    maxServices: null,
    isEnabled: true,
    updatedAt: '2026-01-01T00:00:00.000Z',
} as const

const request = {
    id: '00000000-0000-4000-8000-000000000002',
    status: 'pending',
    requestedServerNodeId: 'node-1',
    decisionServerNodeId: null,
    requestedCpuMillicores: 100,
    requestedMemoryMb: 100,
    requestedServices: 1,
    requesterUserId: 'u1',
    requesterNote: null,
    reviewedByUserId: null,
    reviewerNote: null,
    reviewedAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    updatedAt: '2026-01-01T00:00:00.000Z',
} as const

const fleet = {
    listServers: vi.fn(() => Effect.succeed({ items: [] })),
    setServerCapacity: vi.fn(() => Effect.succeed({})),
    listAllocations: vi.fn(() => Effect.succeed({ items: [allocation] })),
    listMyAllocations: vi.fn(() => Effect.succeed({ items: [allocation] })),
    checkMyAdmission: vi.fn(() =>
        Effect.succeed({
            allowed: true,
            reason: null,
            evaluatedAt: '2026-01-01T00:00:00.000Z',
            candidates: [],
        })
    ),
    createMyAdmissionRequest: vi.fn(() => Effect.succeed(request)),
    listMyAdmissionRequests: vi.fn(() => Effect.succeed({ items: [request] })),
    upsertAllocation: vi.fn(() => Effect.succeed(allocation)),
    deleteAllocation: vi.fn(() => Effect.succeed({ deleted: true })),
    listAdmissionRequests: vi.fn(() => Effect.succeed({ items: [request] })),
    resolveAdmissionRequest: vi.fn(() => Effect.succeed(request)),
} as unknown as FleetServiceShape

const lifecycle: NodeLifecycleServiceShape = {
    previewNodeLifecycle: vi.fn(() =>
        Effect.succeed({
            nodeId: 'node-1',
            swarmNodeId: 'swarm-1',
            action: 'drain' as const,
            currentState: 'active' as const,
            currentStateSource: 'engine' as const,
            allowed: true,
            refusalReason: null,
            summary: 'Draining Node One.',
            willEvict: true,
            affectedServices: [],
            affectedServicesUnavailableReason: null,
            strandedServices: [],
            replacementCapacity: [],
            fleetNodeCount: 2,
            confirmToken: 'tok-1',
            confirmTokenExpiresAt: '2026-12-13T10:10:00.000Z',
            evaluatedAt: '2026-12-13T10:00:00.000Z',
        })
    ),
    applyNodeLifecycle: vi.fn(() =>
        Effect.succeed({
            nodeId: 'node-1',
            swarmNodeId: 'swarm-1',
            action: 'drain' as const,
            state: 'draining' as const,
            previousState: 'active' as const,
            appliedAt: '2026-12-13T10:01:00.000Z',
            actorUserId: 'u1',
        })
    ),
}

const policy = {
    store: {
        capabilities: () => Promise.resolve({ permissions: [], sources: [] }),
    },
    mode: 'off',
} as const

const context = (role: string) => ({
    ...effectContext(
        Context.make(FleetService, fleet).pipe(
            Context.add(NodeLifecycleService, lifecycle),
            Context.add(CurrentActor, Actor.user('u1', role, 's1')),
            Context.add(AccessPolicy, policy)
        )
    ),
    auth: { isLoggedIn: true, session: { id: 's1' }, user: { id: 'u1', role } },
    request: { headers: { 'x-correlation-id': 'c-1' } },
})

const call = <T>(implementation: unknown, input: unknown, role: string) =>
    callProcedure<T>(implementation, input, context(role))

const body = {
    requestedCpuMillicores: 100,
    requestedMemoryMb: 100,
    requestedServices: 1,
}

describe('FleetController authorization', () => {
    const controller = new FleetController()

    beforeEach(() => {
        vi.clearAllMocks()
    })

    const operatorOnly: [string, () => unknown, unknown][] = [
        [
            'setServerCapacity',
            () => controller.setServerCapacity(),
            {
                serverNodeId: 'node-1',
                maxCpuMillicores: 1000,
                maxMemoryMb: 1024,
            },
        ],
        [
            'upsertAllocation',
            () => controller.upsertAllocation(),
            {
                serverNodeId: 'node-1',
                allocationMode: 'shared_slice',
                cpuMillicores: 100,
                memoryMb: 100,
            },
        ],
        [
            'deleteAllocation',
            () => controller.deleteAllocation(),
            { serverNodeId: 'node-1' },
        ],
        [
            'listAdmissionRequests',
            () => controller.listAdmissionRequests(),
            { query: {} },
        ],
        [
            'resolveAdmissionRequest',
            () => controller.resolveAdmissionRequest(),
            {
                requestId: request.id,
                decision: 'approved',
            },
        ],
        [
            'previewNodeLifecycle',
            () => controller.previewNodeLifecycle(),
            { nodeId: 'node-1', action: 'drain' },
        ],
        [
            'applyNodeLifecycle',
            () => controller.applyNodeLifecycle(),
            { nodeId: 'node-1', action: 'drain', confirmToken: 'tok-1' },
        ],
    ]

    it.each(operatorOnly)(
        "refuses a viewer's %s with FORBIDDEN",
        async (_name, implementation, input) => {
            await expect(
                call(implementation(), input, 'viewer')
            ).rejects.toMatchObject({ code: 'FORBIDDEN' })
        }
    )

    it('lets an operator resolve a request and records the reviewer', async () => {
        await call(
            controller.resolveAdmissionRequest(),
            { requestId: request.id, decision: 'approved' },
            'operator'
        )

        expect(fleet.resolveAdmissionRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                requestId: request.id,
                reviewerUserId: 'u1',
            })
        )
    })

    it('scopes my-allocations to the authenticated user', async () => {
        await call(controller.listMyAllocations(), {}, 'viewer')

        expect(fleet.listMyAllocations).toHaveBeenCalledWith('u1')
    })

    it('leaves the self-service reads open to a viewer', async () => {
        await expect(
            call(controller.listServers(), {}, 'viewer')
        ).resolves.toEqual({ items: [] })
        await expect(
            call(controller.checkMyAdmission(), body, 'viewer')
        ).resolves.toMatchObject({ status: 201 })
        await expect(
            call(controller.listMyAdmissionRequests(), { query: {} }, 'viewer')
        ).resolves.toEqual({ items: [request] })
    })
})
