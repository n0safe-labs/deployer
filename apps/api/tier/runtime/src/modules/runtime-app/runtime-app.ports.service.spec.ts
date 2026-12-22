import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { WorkloadAssertionClaims } from '@deployer/runtime-app-contracts'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    type RuntimeAppG03ServiceError,
} from './runtime-app.g03.errors'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { makeFakeEngine, testClaims } from './runtime-app.g04.test-helpers'
import { RuntimeAppH04GcService } from './runtime-app.h04gc.service'
import {
    RuntimeAppH04GcWorker,
    resolveRuntimeAppH04GcConfig,
} from './runtime-app.h04gc.worker'
import {
    RuntimeAppPortLeasesService,
    type RuntimeAppPortLeasesServiceShape,
} from './runtime-app.port-leases.service'
import {
    RuntimeAppPortExposurePort,
    type RuntimeAppPortExposurePortShape,
    type RuntimeAppPortExposureResult,
    type RuntimeAppPortRevokeResult,
} from './runtime-app.ports.exposure'
import {
    RuntimeAppPortsRepository,
    type RuntimeAppPortsRepositoryShape,
} from './runtime-app.ports.repository'
import {
    RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY,
    RUNTIME_APP_PUBLIC_PORT_POOL_DEPENDENCY,
    type RuntimePortPublicationPatch,
    type RuntimePortPublicationRecord,
} from './runtime-app.ports.rules'
import {
    RuntimeAppPortsService,
    type RuntimeAppPortsExpiryResult,
} from './runtime-app.ports.service'
import {
    RuntimeAppSidecarsRepository,
    type RuntimeAppSidecarsRepositoryShape,
} from './runtime-app.sidecars.repository'

import type { RuntimePortLeaseRecord } from './runtime-app.g04.rules'
import type { RuntimeAppSidecarRecord } from './runtime-app.sidecars.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const claims = testClaims({
    scopes: ['network.read', 'network.manage'],
})

type Owned = {
    readonly organizationId: string
    readonly serviceId: string
    readonly deploymentId: string
    readonly workloadId: string
}

function ownerOf(c: WorkloadAssertionClaims): Owned {
    return {
        organizationId: c.organizationId,
        serviceId: c.serviceId,
        deploymentId: c.deploymentId,
        workloadId: c.sub,
    }
}

function makePortsHarness(
    options: {
        readonly env?: Record<string, string>
        readonly now?: () => Date
    } = {}
) {
    let now = NOW
    const env: Record<string, string> = {
        RUNTIME_APP_PUBLIC_PORT_POOL_START: '20000',
        RUNTIME_APP_PUBLIC_PORT_POOL_END: '20002',
        RUNTIME_APP_PUBLIC_HOST: 'apps.example.com',
        RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD: '5',
        RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_PER_MINUTE: '10',
        ...options.env,
    }
    const state = {
        rows: [] as RuntimePortPublicationRecord[],
        audits: [] as {
            action: string
            outcome: string
            reason?: string | null
            metadata?: unknown
        }[],
        ids: new Set<string>(),
        usedPorts: new Set<string>(),
        sidecars: new Map<string, Owned & { status: string }>(),
        processes: new Map<string, Owned & { status: string }>(),
    }
    const portKey = (nodeId: string, protocol: string, port: number) =>
        `${nodeId}:${protocol}:${String(port)}`
    const inScope = (row: Owned, c: WorkloadAssertionClaims | Owned) =>
        row.organizationId === c.organizationId &&
        row.serviceId === c.serviceId &&
        row.deploymentId === c.deploymentId &&
        row.workloadId === ('sub' in c ? c.sub : c.workloadId)
    const repo: RuntimeAppPortsRepositoryShape & { state: typeof state } = {
        state,
        listPublications(c) {
            return Promise.resolve(
                state.rows
                    .filter((row) => inScope(row, c))
                    .sort(
                        (a, b) =>
                            b.createdAt.getTime() - a.createdAt.getTime() ||
                            a.id.localeCompare(b.id)
                    )
            )
        },
        findPublication(c, id) {
            return Promise.resolve(
                state.rows.find((row) => inScope(row, c) && row.id === id) ??
                    null
            )
        },
        findPublicationByIdempotency(c, key) {
            return Promise.resolve(
                state.rows.find(
                    (row) => inScope(row, c) && row.idempotencyKey === key
                ) ?? null
            )
        },
        insertPublication(row) {
            if (row.idempotencyKey !== null) {
                if (
                    state.rows.some(
                        (existing) =>
                            inScope(existing, row) &&
                            existing.idempotencyKey === row.idempotencyKey
                    )
                ) {
                    throw new Error('unique conflict')
                }
            }
            if (
                state.rows.some(
                    (existing) =>
                        existing.nodeId === row.nodeId &&
                        existing.publicPort === row.publicPort &&
                        existing.protocol === row.protocol &&
                        ['allocated', 'exposed', 'refused'].includes(
                            existing.status
                        )
                )
            ) {
                throw new Error('unique conflict')
            }
            const stored: RuntimePortPublicationRecord = {
                ...row,
                metadata: { ...row.metadata },
            }
            state.rows.push(stored)
            state.ids.add(stored.id)
            return Promise.resolve(stored)
        },
        updatePublication(c, id, patch: RuntimePortPublicationPatch) {
            const index = state.rows.findIndex(
                (row) => inScope(row, c) && row.id === id
            )
            if (index < 0) return Promise.resolve(null)
            const current = state.rows[index]
            if (current === undefined) return Promise.resolve(null)
            const next = {
                ...current,
                ...patch,
                metadata: patch.metadata
                    ? { ...patch.metadata }
                    : current.metadata,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimePortPublicationRecord
            state.rows[index] = next
            return Promise.resolve(next)
        },
        countActivePublications(c) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        ['allocated', 'exposed', 'refused'].includes(row.status)
                ).length
            )
        },
        countPublicationsSince(c, since) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        row.createdAt.getTime() >= since.getTime()
                ).length
            )
        },
        findUsedPorts(input) {
            const used: number[] = []
            for (
                let port = input.rangeStart;
                port <= input.rangeEnd;
                port += 1
            ) {
                if (
                    state.usedPorts.has(
                        portKey(input.nodeId, input.protocol, port)
                    )
                ) {
                    used.push(port)
                }
            }
            return Promise.resolve(used)
        },
        listExpiredPublications(at) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        ['allocated', 'exposed', 'refused'].includes(
                            row.status
                        ) &&
                        row.expiresAt !== null &&
                        row.expiresAt.getTime() <= at.getTime()
                )
            )
        },
        findOwnedSidecarRef(c, id) {
            const row = state.sidecars.get(id)
            return Promise.resolve(
                row && inScope(row, c) ? { id, status: row.status } : null
            )
        },
        findOwnedProcessRef(c, id) {
            const row = state.processes.get(id)
            return Promise.resolve(
                row && inScope(row, c) ? { id, status: row.status } : null
            )
        },
        recordAudit(event) {
            state.audits.push({
                action: event.action,
                outcome: event.outcome,
                reason: event.reason,
                metadata: event.metadata,
            })
            return Promise.resolve()
        },
    }

    const leaseState = {
        allocations: [] as {
            nodeId: string
            port: number
            protocol: 'tcp' | 'udp'
            processId?: string | null
            expiresAt?: Date | null
            reason?: string | null
        }[],
        releases: [] as string[],
        leases: new Map<string, RuntimePortLeaseRecord>(),
        conflictPorts: new Set<number>(),
    }
    const leaseService: RuntimeAppPortLeasesServiceShape = {
        allocatePortLease(c, input) {
            leaseState.allocations.push(input)
            const key = portKey(input.nodeId, input.protocol, input.port)
            if (
                state.usedPorts.has(key) ||
                leaseState.conflictPorts.has(input.port)
            ) {
                return Effect.fail(
                    new RuntimeAppG03ConflictError(
                        'port_lease_conflict',
                        'Port lease conflict'
                    )
                )
            }
            if (input.port < 20000 || input.port > 20002) {
                return Effect.fail(
                    new RuntimeAppG03ConflictError(
                        'node_port_conflict',
                        'Node port conflict'
                    )
                )
            }
            const at = options.now?.() ?? now
            const id = randomUUID()
            const lease: RuntimePortLeaseRecord = {
                id,
                organizationId: c.organizationId,
                projectId: c.projectId,
                environmentId: c.environmentId,
                environment: c.environment,
                serviceId: c.serviceId,
                deploymentId: c.deploymentId,
                workloadId: c.sub,
                nodeId: input.nodeId,
                processId: input.processId ?? null,
                port: input.port,
                protocol: input.protocol,
                status: 'active',
                reason: input.reason ?? null,
                releasedAt: null,
                expiresAt: input.expiresAt ?? null,
                createdAt: at,
                updatedAt: at,
            }
            leaseState.leases.set(id, lease)
            state.usedPorts.add(key)
            return Effect.succeed(lease)
        },
        releasePortLease(c, leaseId) {
            leaseState.releases.push(leaseId)
            const lease = leaseState.leases.get(leaseId)
            if (lease === undefined) {
                return Effect.fail(
                    new RuntimeAppG03NotFoundError(
                        'port_lease_not_found',
                        'Port lease not found'
                    )
                )
            }
            if (
                lease.organizationId !== c.organizationId ||
                lease.serviceId !== c.serviceId ||
                lease.deploymentId !== c.deploymentId ||
                lease.workloadId !== c.sub
            ) {
                return Effect.fail(
                    new RuntimeAppG03NotFoundError(
                        'port_lease_not_found',
                        'Port lease not found'
                    )
                )
            }
            state.usedPorts.delete(
                portKey(lease.nodeId, lease.protocol, lease.port)
            )
            const released: RuntimePortLeaseRecord = {
                ...lease,
                status: 'released',
                releasedAt: options.now?.() ?? now,
                updatedAt: options.now?.() ?? now,
            }
            leaseState.leases.set(leaseId, released)
            return Effect.succeed(released)
        },
        gcPortLeases() {
            return Effect.succeed([])
        },
        findNodeConflicts() {
            return Effect.succeed(false)
        },
    }

    const exposureState = {
        exposeMode: 'success' as 'success' | 'refusal',
        revokeMode: 'success' as 'success' | 'refusal',
        exposeCalls: [] as RuntimePortPublicationRecord[],
        revokeCalls: [] as RuntimePortPublicationRecord[],
    }
    const exposureRefusal = (dependency = 'ingress-provider') => ({
        code: 'ingress_provider_unavailable' as const,
        dependency,
        manualPath: 'Operator → Network → Ingress',
        message: 'ingress provider unavailable',
    })
    const exposure: RuntimeAppPortExposurePortShape & {
        state: typeof exposureState
    } = {
        state: exposureState,
        expose(input): Promise<RuntimeAppPortExposureResult> {
            exposureState.exposeCalls.push(input.publication)
            if (exposureState.exposeMode === 'refusal') {
                return Promise.resolve({
                    ok: false,
                    refusal: exposureRefusal(),
                })
            }
            return Promise.resolve({
                ok: true,
                provider: 'ingress',
                routeId: randomUUID(),
                routeName: `route-${String(input.publication.publicPort)}`,
            })
        },
        revoke(input): Promise<RuntimeAppPortRevokeResult> {
            exposureState.revokeCalls.push(input.publication)
            if (exposureState.revokeMode === 'refusal') {
                return Promise.resolve({
                    ok: false,
                    refusal: exposureRefusal('fleet-ingress'),
                })
            }
            return Promise.resolve({ ok: true })
        },
    }

    const service = new RuntimeAppPortsService.live({
        now: () => now,
        env,
    })
    const context = Context.empty().pipe(
        Context.add(RuntimeAppPortsRepository, repo),
        Context.add(RuntimeAppPortLeasesService, leaseService),
        Context.add(RuntimeAppPortExposurePort, exposure)
    )
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E>).pipe(
                Effect.provide(context as never)
            )
        )
    const runExit = async <A, E>(effect: Effect.Effect<A, E, unknown>) => {
        try {
            return { ok: true as const, value: await run(effect) }
        } catch (error) {
            return { ok: false as const, error: error as E }
        }
    }
    return {
        repo,
        leaseService,
        leaseState,
        exposure,
        exposureState,
        state,
        service,
        now: () => now,
        setNow: (d: Date) => {
            now = d
        },
        run,
        runExit,
    }
}

function allocateInput(overrides: Record<string, unknown> = {}) {
    return {
        targetPort: 8080,
        protocol: 'tcp',
        ttlSeconds: 120,
        ...overrides,
    }
}

async function allocateSuccess(
    h: ReturnType<typeof makePortsHarness>,
    overrides: Record<string, unknown> = {},
    key?: string
) {
    return h.run(h.service.allocatePort(claims, allocateInput(overrides), key))
}

describe('public ports service', () => {
    it('lists, allocates from the pool, maps view, and audits', async () => {
        const h = makePortsHarness()
        const listed = await h.run(h.service.listPorts(claims))
        expect(listed).toMatchObject({
            serviceId: claims.serviceId,
            deploymentId: claims.deploymentId,
            environment: claims.environment,
            publications: [],
            quota: { maxActive: 5, active: 0 },
        })

        const publication = await allocateSuccess(h)
        expect(publication).toMatchObject({
            targetPort: 8080,
            publicPort: 20000,
            publicHost: 'apps.example.com',
            publicUrl: 'https://apps.example.com:20000',
            protocol: 'tcp',
            status: 'allocated',
            processId: null,
            sidecarId: null,
            ingress: { provider: null, routeId: null, routeName: null },
            refusal: null,
        })
        expect(h.leaseState.allocations[0]).toMatchObject({
            nodeId: claims.node,
            port: 20000,
            protocol: 'tcp',
            processId: null,
            reason: 'public-port',
        })
        expect(h.state.rows[0]).toMatchObject({
            status: 'allocated',
            publicPort: 20000,
            expiresAt: new Date(NOW.getTime() + 120_000),
        })
        expect(h.state.audits).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    action: 'network.ports.list',
                    outcome: 'allowed',
                }),
                expect.objectContaining({
                    action: 'network.ports.allocate',
                    outcome: 'allowed',
                }),
            ])
        )
        const after = await h.run(h.service.listPorts(claims))
        expect(after.publications).toHaveLength(1)
        expect(after.quota.active).toBe(1)
    })

    it('validates input and returns typed pool/host/quota/rate refusals', async () => {
        const invalidH = makePortsHarness()
        const invalid = await invalidH.runExit(
            invalidH.service.allocatePort(claims, { targetPort: 0 })
        )
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(invalid.error).toBeInstanceOf(
                RuntimeAppG03InvalidArgumentError
            )
            expect(
                (invalid.error).reason
            ).toBe('invalid_target_port')
        }

        const poolH = makePortsHarness({
            env: { RUNTIME_APP_PUBLIC_PORT_POOL_START: '' },
        })
        const poolRefused = await poolH.runExit(
            poolH.service.allocatePort(claims, allocateInput())
        )
        expect(poolRefused.ok).toBe(false)
        if (!poolRefused.ok) {
            expect(poolRefused.error).toBeInstanceOf(
                RuntimeAppG03PreconditionError
            )
            const err = poolRefused.error
            expect(err.reason).toBe('public_port_pool_unavailable')
            expect(err.details).toMatchObject({
                dependency: RUNTIME_APP_PUBLIC_PORT_POOL_DEPENDENCY,
            })
        }

        const hostH = makePortsHarness({ env: { RUNTIME_APP_PUBLIC_HOST: '' } })
        const hostRefused = await hostH.runExit(
            hostH.service.allocatePort(claims, allocateInput())
        )
        expect(hostRefused.ok).toBe(false)
        if (!hostRefused.ok) {
            expect(hostRefused.error).toBeInstanceOf(
                RuntimeAppG03PreconditionError
            )
            const err = hostRefused.error
            expect(err.reason).toBe('public_host_unavailable')
            expect(err.details.dependency).toBe(
                RUNTIME_APP_PUBLIC_PORT_HOST_DEPENDENCY
            )
        }

        const quotaH = makePortsHarness({
            env: { RUNTIME_APP_PUBLIC_PORT_MAX_PER_WORKLOAD: '1' },
        })
        await allocateSuccess(quotaH)
        const quota = await quotaH.runExit(
            quotaH.service.allocatePort(
                claims,
                allocateInput({ targetPort: 9090 })
            )
        )
        expect(quota.ok).toBe(false)
        if (!quota.ok) {
            expect(quota.error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
            expect(
                (quota.error).reason
            ).toBe('quota_exceeded')
        }

        const rateH = makePortsHarness({
            env: {
                RUNTIME_APP_PUBLIC_PORT_ALLOCATE_RATE_LIMIT_PER_MINUTE: '1',
            },
        })
        await allocateSuccess(rateH)
        const rate = await rateH.runExit(
            rateH.service.allocatePort(
                claims,
                allocateInput({ targetPort: 9090 })
            )
        )
        expect(rate.ok).toBe(false)
        if (!rate.ok) {
            expect(rate.error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
            expect((rate.error).reason).toBe(
                'rate_limit_exceeded'
            )
        }
    })

    it('skips used and conflicted pool ports and reports pool exhaustion', async () => {
        const h = makePortsHarness()
        h.state.usedPorts.add(`${claims.node}:tcp:20000`)
        h.leaseState.conflictPorts.add(20001)
        const publication = await allocateSuccess(h)
        expect(publication.publicPort).toBe(20002)
        expect(h.leaseState.allocations.map((a) => a.port)).toEqual([
            20001, 20002,
        ])

        const exhausted = makePortsHarness()
        exhausted.state.usedPorts.add(`${claims.node}:tcp:20000`)
        exhausted.state.usedPorts.add(`${claims.node}:tcp:20001`)
        exhausted.state.usedPorts.add(`${claims.node}:tcp:20002`)
        const result = await exhausted.runExit(
            exhausted.service.allocatePort(claims, allocateInput())
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toBeInstanceOf(RuntimeAppG03ConflictError)
            expect((result.error).reason).toBe(
                'port_pool_exhausted'
            )
        }
    })

    it('replays idempotent allocations and rejects conflicting bodies', async () => {
        const h = makePortsHarness()
        const first = await allocateSuccess(h, {}, 'idem-1')
        const allocationsAfterFirst = h.leaseState.allocations.length
        const replay = await allocateSuccess(h, {}, 'idem-1')
        expect(replay.id).toBe(first.id)
        expect(replay.publicPort).toBe(first.publicPort)
        expect(h.leaseState.allocations).toHaveLength(allocationsAfterFirst)
        expect(h.state.rows).toHaveLength(1)

        const conflict = await h.runExit(
            h.service.allocatePort(
                claims,
                allocateInput({ targetPort: 9999 }),
                'idem-1'
            )
        )
        expect(conflict.ok).toBe(false)
        if (!conflict.ok) {
            expect(conflict.error).toBeInstanceOf(RuntimeAppG03ConflictError)
            expect((conflict.error).reason).toBe(
                'idempotency_conflict'
            )
        }
    })

    it('verifies owned sidecar/process references and rejects foreign ids', async () => {
        const h = makePortsHarness()
        const sidecarId = randomUUID()
        h.state.sidecars.set(sidecarId, {
            ...ownerOf(claims),
            status: 'running',
        })
        const withSidecar = await allocateSuccess(h, { sidecarId })
        expect(withSidecar.sidecarId).toBe(sidecarId)

        const removedId = randomUUID()
        h.state.sidecars.set(removedId, {
            ...ownerOf(claims),
            status: 'removed',
        })
        const removed = await h.runExit(
            h.service.allocatePort(
                claims,
                allocateInput({ sidecarId: removedId })
            )
        )
        expect(removed.ok).toBe(false)
        if (!removed.ok) {
            expect(removed.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect(
                (removed.error).reason
            ).toBe('sidecar_removed')
        }

        const foreignId = randomUUID()
        h.state.sidecars.set(foreignId, {
            ...ownerOf(testClaims({ organizationId: 'other-org' })),
            status: 'running',
        })
        const foreignSidecar = await h.runExit(
            h.service.allocatePort(
                claims,
                allocateInput({ sidecarId: foreignId })
            )
        )
        expect(foreignSidecar.ok).toBe(false)
        if (!foreignSidecar.ok) {
            expect(foreignSidecar.error).toBeInstanceOf(
                RuntimeAppG03NotFoundError
            )
            expect(
                (foreignSidecar.error).reason
            ).toBe('sidecar_not_found')
        }

        const processId = randomUUID()
        const unknownProcess = await h.runExit(
            h.service.allocatePort(claims, allocateInput({ processId }))
        )
        expect(unknownProcess.ok).toBe(false)
        if (!unknownProcess.ok) {
            expect(unknownProcess.error).toBeInstanceOf(
                RuntimeAppG03NotFoundError
            )
            expect(
                (unknownProcess.error).reason
            ).toBe('process_not_found')
        }
        h.state.processes.set(processId, {
            ...ownerOf(claims),
            status: 'running',
        })
        const ownProcess = await allocateSuccess(h, { processId })
        expect(ownProcess.processId).toBe(processId)
    })

    it('exposes through the injected port, persists refusal and hides foreign rows', async () => {
        const h = makePortsHarness()
        const publication = await allocateSuccess(h)
        const exposed = await h.run(
            h.service.exposePort(claims, publication.id, {})
        )
        expect(exposed).toMatchObject({
            status: 'exposed',
            ingress: {
                provider: 'ingress',
                routeName: expect.stringMatching(/^route-20000$/),
            },
            refusal: null,
        })
        expect(exposed.ingress.routeId).toBeTruthy()
        const again = await h.run(
            h.service.exposePort(claims, publication.id, {})
        )
        expect(again.status).toBe('exposed')
        expect(h.exposureState.exposeCalls).toHaveLength(1)

        const refuseH = makePortsHarness()
        refuseH.exposureState.exposeMode = 'refusal'
        const refusedPub = await allocateSuccess(refuseH)
        const refused = await refuseH.runExit(
            refuseH.service.exposePort(claims, refusedPub.id, {})
        )
        expect(refused.ok).toBe(false)
        if (!refused.ok) {
            expect(refused.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            const err = refused.error
            expect(err.reason).toBe('ingress_provider_unavailable')
            expect(err.details).toMatchObject({
                dependency: 'ingress-provider',
            })
        }
        expect(refuseH.state.rows[0]).toMatchObject({
            status: 'refused',
            refusalCode: 'ingress_provider_unavailable',
            dependency: 'ingress-provider',
        })
        const refusedView = await refuseH.run(refuseH.service.listPorts(claims))
        expect(refusedView.publications[0]!.refusal).toMatchObject({
            code: 'ingress_provider_unavailable',
            dependency: 'ingress-provider',
        })

        refuseH.exposureState.exposeMode = 'success'
        const retried = await refuseH.run(
            refuseH.service.exposePort(claims, refusedPub.id, {})
        )
        expect(retried.status).toBe('exposed')
        expect(retried.refusal).toBeNull()

        const foreign = testClaims({ organizationId: 'other-org' })
        const foreignExpose = await h.runExit(
            h.service.exposePort(foreign, publication.id, {})
        )
        expect(foreignExpose.ok).toBe(false)
        if (!foreignExpose.ok) {
            expect(foreignExpose.error).toBeInstanceOf(
                RuntimeAppG03NotFoundError
            )
            expect(
                (foreignExpose.error).reason
            ).toBe('port_publication_not_found')
        }
    })

    it('releases unexposed and exposed publications, persisting revoke refusal and leaving exposed on refusal', async () => {
        const h = makePortsHarness()
        const unexposed = await allocateSuccess(h)
        const released = await h.run(
            h.service.releasePort(claims, unexposed.id)
        )
        expect(released.status).toBe('released')
        expect(released.releasedAt).not.toBeNull()
        expect(h.leaseState.releases).toEqual([unexposed.leaseId])
        const releaseAgain = await h.run(
            h.service.releasePort(claims, unexposed.id)
        )
        expect(releaseAgain.status).toBe('released')
        expect(h.leaseState.releases).toHaveLength(1)

        const exposedH = makePortsHarness()
        const pub = await allocateSuccess(exposedH)
        await exposedH.run(exposedH.service.exposePort(claims, pub.id, {}))
        exposedH.exposureState.revokeMode = 'refusal'
        const refusal = await exposedH.runExit(
            exposedH.service.releasePort(claims, pub.id)
        )
        expect(refusal.ok).toBe(false)
        if (!refusal.ok) {
            expect(refusal.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            const err = refusal.error
            expect(err.reason).toBe('ingress_provider_unavailable')
            expect(err.details).toMatchObject({ dependency: 'fleet-ingress' })
        }
        expect(exposedH.state.rows[0]).toMatchObject({
            status: 'exposed',
            revokeRefusalCode: 'ingress_provider_unavailable',
            revokeDependency: 'fleet-ingress',
        })
        expect(exposedH.leaseState.releases).toHaveLength(0)

        exposedH.exposureState.revokeMode = 'success'
        const releasedExposed = await exposedH.run(
            exposedH.service.releasePort(claims, pub.id)
        )
        expect(releasedExposed.status).toBe('released')
        expect(releasedExposed.releasedAt).not.toBeNull()
        expect(exposedH.state.rows[0]!.routeRevokedAt).not.toBeNull()
        expect(exposedH.leaseState.releases).toEqual([pub.leaseId])
    })

    it('expires due publications: revokes exposed routes, releases leases, persists refusal and is idempotent', async () => {
        const h = makePortsHarness()
        const allocated = await allocateSuccess(h)
        const exposed = await allocateSuccess(h, { targetPort: 9090 })
        await h.run(h.service.exposePort(claims, exposed.id, {}))
        h.exposureState.revokeMode = 'refusal'
        const later = new Date(NOW.getTime() + 200_000)
        const result = await h.run(h.service.expireDue(later))
        expect(result).toEqual({
            expired: 2,
            revoked: 0,
            revokeRefused: 1,
        })
        expect(h.state.rows.find((r) => r.id === allocated.id)).toMatchObject({
            status: 'expired',
            releasedAt: later,
        })
        expect(h.state.rows.find((r) => r.id === exposed.id)).toMatchObject({
            status: 'expired',
            releasedAt: later,
            revokeRefusalCode: 'ingress_provider_unavailable',
            revokeDependency: 'fleet-ingress',
        })
        expect(h.leaseState.releases.sort()).toEqual(
            [allocated.leaseId, exposed.leaseId].sort()
        )
        expect(
            h.state.audits.filter(
                (audit) => audit.action === 'gc.port_publication.expired'
            )
        ).toHaveLength(2)
        const second = await h.run(h.service.expireDue(later))
        expect(second).toEqual({
            expired: 0,
            revoked: 0,
            revokeRefused: 0,
        })

        const revokeH = makePortsHarness()
        const pub = await allocateSuccess(revokeH)
        await revokeH.run(revokeH.service.exposePort(claims, pub.id, {}))
        const revoked = await revokeH.run(
            revokeH.service.expireDue(new Date(NOW.getTime() + 200_000))
        )
        expect(revoked).toEqual({
            expired: 1,
            revoked: 1,
            revokeRefused: 0,
        })
        expect(revokeH.state.rows[0]).toMatchObject({
            status: 'expired',
            routeRevokedAt: new Date(NOW.getTime() + 200_000),
        })
        expect(revokeH.exposureState.revokeCalls).toHaveLength(1)
    })
})

describe('H04 GC service and worker', () => {
    function makeGcHarness() {
        const sidecarId = '00000000-0000-4000-8000-000000000050'
        const owner = ownerOf(claims)
        const sidecarRow: RuntimeAppSidecarRecord = {
            id: sidecarId,
            organizationId: owner.organizationId,
            projectId: claims.projectId,
            environmentId: claims.environmentId,
            environment: claims.environment,
            serviceId: owner.serviceId,
            deploymentId: owner.deploymentId,
            workloadId: owner.workloadId,
            nodeId: claims.node,
            parentProcessId: null,
            name: 'expired-sidecar',
            image: 'registry.example/sidecar',
            imageDigest: `sha256:${'b'.repeat(64)}`,
            command: ['node', 'sidecar.js'],
            spec: {},
            ownershipLabels: { 'deployer.sidecar': 'true' },
            status: 'running',
            containerId: 'sidecar-container-1',
            exitCode: null,
            restartCount: 0,
            pidsLimit: 128,
            memoryBytes: 1024,
            nanoCpus: 100,
            diskBytes: 1024,
            expiresAt: new Date(NOW.getTime() - 1000),
            stoppedAt: null,
            removedAt: null,
            lastError: null,
            createdBy: 'actor',
            createdAt: new Date(NOW.getTime() - 10_000),
            updatedAt: new Date(NOW.getTime() - 10_000),
        }
        const rows = [sidecarRow]
        const audits: { action: string; resourceId?: string | null }[] = []
        const sidecarRepo: RuntimeAppSidecarsRepositoryShape & {
            rows: RuntimeAppSidecarRecord[]
        } = {
            rows,
            listSidecars() {
                return Promise.resolve([...rows])
            },
            findSidecar(_c, id) {
                return Promise.resolve(rows.find((r) => r.id === id) ?? null)
            },
            findSidecarByName() {
                return Promise.resolve(null)
            },
            countActiveSidecars() {
                return Promise.resolve(
                    rows.filter(
                        (r) =>
                            r.status === 'starting' || r.status === 'running'
                    ).length
                )
            },
            countCreatesSince() {
                return Promise.resolve(0)
            },
            insertSidecar(row) {
                rows.push(row)
                return Promise.resolve(row)
            },
            updateSidecar(_c, id, patch) {
                const index = rows.findIndex((r) => r.id === id)
                if (index < 0) return Promise.resolve(null)
                const current = rows[index]
                if (current === undefined) return Promise.resolve(null)
                const next = {
                    ...current,
                    ...patch,
                    updatedAt: patch.updatedAt ?? new Date(),
                } as RuntimeAppSidecarRecord
                rows[index] = next
                return Promise.resolve(next)
            },
            findParentProcess() {
                return Promise.resolve(null)
            },
            getWorkloadPolicy() {
                return Promise.resolve({ base: null, hardening: null })
            },
            listExpiredSidecars(now) {
                return Promise.resolve(
                    rows.filter(
                        (r) =>
                            (r.status === 'starting' ||
                                r.status === 'running') &&
                            r.expiresAt !== null &&
                            r.expiresAt.getTime() <= now.getTime()
                    )
                )
            },
            recordAudit(event) {
                audits.push({
                    action: event.action,
                    resourceId: event.resourceId,
                })
                return Promise.resolve()
            },
        }
        const engine = makeFakeEngine()
        engine.containers.set('sidecar-container-1', {
            id: 'sidecar-container-1',
            name: 'sidecar-container',
            labels: {},
            status: 'running',
            health: 'unknown',
        })
        const expireDue = vi.fn(
            (): Promise<RuntimeAppPortsExpiryResult> =>
                Promise.resolve({
                    expired: 1,
                    revoked: 1,
                    revokeRefused: 0,
                })
        )
        const portsService = {
            expireDue: vi.fn((_now?: Date) =>
                Effect.tryPromise({
                    try: () => expireDue(),
                    catch: (cause) => cause as RuntimeAppG03ServiceError,
                })
            ),
        }
        const service = new RuntimeAppH04GcService.live({ now: () => NOW })
        return {
            sidecarRepo,
            sidecarId,
            rows,
            audits,
            engine,
            portsService,
            expireDue,
            service,
        }
    }

    it('ticks sidecar expiry and port expiry idempotently with audits', async () => {
        const h = makeGcHarness()
        h.expireDue.mockResolvedValueOnce({
            expired: 1,
            revoked: 1,
            revokeRefused: 0,
        })
        h.expireDue.mockResolvedValueOnce({
            expired: 0,
            revoked: 0,
            revokeRefused: 0,
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAppSidecarsRepository, h.sidecarRepo),
            Context.add(ProcessEnginePort, h.engine as never),
            Context.add(RuntimeAppPortsService, h.portsService as never)
        )
        const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
            Effect.runPromise(
                (effect as Effect.Effect<A, E>).pipe(
                    Effect.provide(context as never)
                )
            )
        const first = await run(h.service.tick(NOW))
        expect(first).toEqual({
            tickedAt: NOW.toISOString(),
            sidecarsExpired: 1,
            portsExpired: 1,
            portsRevoked: 1,
            portsRevokeRefused: 0,
        })
        expect(h.rows[0]).toMatchObject({
            status: 'stopped',
            containerId: null,
            stoppedAt: NOW,
            lastError: 'ttl_expired',
        })
        expect(h.engine.calls).toContain('removeProcess')
        expect(h.audits).toContainEqual({
            action: 'gc.sidecar.expired',
            resourceId: h.sidecarId,
        })
        expect(h.portsService.expireDue).toHaveBeenCalledWith(NOW)
        const second = await run(
            h.service.tick(new Date(NOW.getTime() + 60_000))
        )
        expect(second.sidecarsExpired).toBe(0)
        expect(second.portsExpired).toBe(0)
        expect(h.portsService.expireDue).toHaveBeenCalledTimes(2)
    })

    it('worker runs bounded sleep-first lifecycle, respects disable flag and captures failures', async () => {
        expect(
            resolveRuntimeAppH04GcConfig({
                RUNTIME_APP_H04_GC_ENABLED: 'false',
                RUNTIME_APP_H04_GC_INTERVAL_MS: '5',
            })
        ).toEqual({ enabled: false, intervalMs: 1000 })
        expect(
            resolveRuntimeAppH04GcConfig({
                RUNTIME_APP_H04_GC_INTERVAL_MS: '999999999',
            })
        ).toEqual({ enabled: true, intervalMs: 3_600_000 })

        const h = makeGcHarness()
        const worker = new RuntimeAppH04GcWorker.live({
            env: {
                RUNTIME_APP_H04_GC_ENABLED: 'true',
                RUNTIME_APP_H04_GC_INTERVAL_MS: '60000',
            },
            now: () => NOW,
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAppSidecarsRepository, h.sidecarRepo),
            Context.add(ProcessEnginePort, h.engine as never),
            Context.add(RuntimeAppPortsService, h.portsService as never),
            Context.add(RuntimeAppH04GcService, h.service)
        )
        const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
            Effect.runPromise(
                (effect as Effect.Effect<A, E>).pipe(
                    Effect.provide(context as never)
                )
            )
        const ticked = await run(worker.tick({ now: NOW }))
        expect(ticked).toMatchObject({
            ran: true,
            skipped: false,
            reason: null,
            error: null,
        })
        expect(ticked.result?.sidecarsExpired).toBe(1)

        const disabledWorker = new RuntimeAppH04GcWorker.live({
            env: { RUNTIME_APP_H04_GC_ENABLED: 'false' },
        })
        const disabled = await run(disabledWorker.tick({ now: NOW }))
        expect(disabled).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            result: null,
            error: null,
        })

        const brokenContext = Context.empty().pipe(
            Context.add(RuntimeAppH04GcService, {
                tick: () =>
                    Effect.fail(
                        new RuntimeAppG03ConflictError('broken', 'broken gc')
                    ),
            })
        )
        const broken = await Effect.runPromise(
            (
                worker.tick({ now: NOW }) as Effect.Effect<
                    unknown
                >
            ).pipe(Effect.provide(brokenContext as never))
        )
        expect(broken).toMatchObject({
            ran: false,
            skipped: false,
            error: expect.stringContaining('broken'),
        })
    })
})
