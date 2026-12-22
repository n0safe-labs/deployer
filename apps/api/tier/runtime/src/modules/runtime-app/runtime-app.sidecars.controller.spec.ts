import '@orpc/effect/extensions/effect'

import { randomUUID } from 'node:crypto'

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

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03NotFoundError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { DEFAULT_G04_CONFIG } from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    makeFakeEngine,
    testClaims,
} from './runtime-app.g04.test-helpers'
import {
    RuntimeAppPortLeasesService,
    type RuntimeAppPortLeasesServiceShape,
} from './runtime-app.port-leases.service'
import { RuntimeAppPortsController } from './runtime-app.ports.controller'
import {
    RuntimeAppPortExposurePort,
    type RuntimeAppPortExposurePortShape,
} from './runtime-app.ports.exposure'
import {
    RuntimeAppPortsRepository,
    type RuntimeAppPortsRepositoryShape,
} from './runtime-app.ports.repository'
import { RuntimeAppPortsService } from './runtime-app.ports.service'
import { RuntimeAppSidecarsController } from './runtime-app.sidecars.controller'
import { RuntimeAppSidecarEnvResolver } from './runtime-app.sidecars.env'
import {
    RuntimeAppSidecarsRepository,
    type RuntimeAppSidecarsRepositoryShape,
} from './runtime-app.sidecars.repository'
import { RuntimeAppSidecarsService } from './runtime-app.sidecars.service'

import type { RuntimePortLeaseRecord } from './runtime-app.g04.rules'
import type {
    RuntimePortPublicationPatch,
    RuntimePortPublicationRecord,
} from './runtime-app.ports.rules'
import type {
    RuntimeAppSidecarPatch,
    RuntimeAppSidecarRecord,
} from './runtime-app.sidecars.rules'

const SECRET = 'test-platform-secret'
const NOW = new Date('2026-01-05T00:00:00.000Z')
const NOW_SECONDS = Math.floor(Date.now() / 1000)
const claims = testClaims({
    scopes: [
        'sidecars.read',
        'sidecars.manage',
        'network.read',
        'network.manage',
    ],
})

function token(
    scopes: readonly string[] = claims.scopes,
    overrides: Partial<WorkloadAssertionInput> = {}
): string {
    const base: WorkloadAssertionInput = {
        aud: claims.aud,
        sub: claims.sub,
        serviceId: claims.serviceId,
        deploymentId: claims.deploymentId,
        node: claims.node,
        projectId: claims.projectId,
        organizationId: claims.organizationId,
        environment: claims.environment,
        environmentId: claims.environmentId,
        scopes: scopes as WorkloadAssertionInput['scopes'],
        jti: claims.jti,
        requestId: claims.requestId,
        traceparent: claims.traceparent,
        ...overrides,
    }
    return signWorkloadAssertion(SECRET, base, NOW_SECONDS)
}

function requestWithToken(
    authToken: string,
    headers: Record<string, string> = {}
) {
    const headersObj = new Headers()
    headersObj.set(WORKLOAD_ASSERTION_HEADER, authToken)
    for (const [key, value] of Object.entries(headers)) {
        headersObj.set(key, value)
    }
    return new Request('http://svc-runtime.test/app/v1/runtime', {
        headers: headersObj,
    })
}

function makeSidecarMemoryRepo() {
    const state = {
        rows: [] as RuntimeAppSidecarRecord[],
        audits: [] as { action: string; outcome: string }[],
    }
    const inScope = (row: RuntimeAppSidecarRecord, c: typeof claims) =>
        row.organizationId === c.organizationId &&
        row.serviceId === c.serviceId &&
        row.deploymentId === c.deploymentId &&
        row.workloadId === c.sub
    const repo: RuntimeAppSidecarsRepositoryShape & { state: typeof state } = {
        state,
        listSidecars(c) {
            return Promise.resolve(
                state.rows.filter((row) => inScope(row, c))
            )
        },
        findSidecar(c, id) {
            return Promise.resolve(
                state.rows.find((row) => inScope(row, c) && row.id === id) ??
                    null
            )
        },
        findSidecarByName(c, name) {
            return Promise.resolve(
                state.rows.find(
                    (row) => inScope(row, c) && row.name === name
                ) ?? null
            )
        },
        countActiveSidecars(c) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        (row.status === 'starting' || row.status === 'running')
                ).length
            )
        },
        countCreatesSince() {
            return Promise.resolve(0)
        },
        insertSidecar(row) {
            state.rows.push(row)
            return Promise.resolve(row)
        },
        updateSidecar(c, id, patch: RuntimeAppSidecarPatch) {
            const index = state.rows.findIndex(
                (row) => inScope(row, c) && row.id === id
            )
            if (index < 0) return Promise.resolve(null)
            const current = state.rows[index]
            if (current === undefined) return Promise.resolve(null)
            const next = {
                ...current,
                ...patch,
                updatedAt: patch.updatedAt ?? NOW,
            } as RuntimeAppSidecarRecord
            state.rows[index] = next
            return Promise.resolve(next)
        },
        findParentProcess() {
            return Promise.resolve(null)
        },
        getWorkloadPolicy() {
            return Promise.resolve({ base: null, hardening: null })
        },
        listExpiredSidecars() {
            return Promise.resolve([])
        },
        recordAudit(event) {
            state.audits.push({
                action: event.action,
                outcome: event.outcome,
            })
            return Promise.resolve()
        },
    }
    return repo
}

function makeSidecarContext(
    options: {
        readonly repo?: ReturnType<typeof makeSidecarMemoryRepo>
        readonly scopes?: readonly string[]
        readonly tokenOverrides?: Partial<WorkloadAssertionInput>
    } = {}
) {
    const repo = options.repo ?? makeSidecarMemoryRepo()
    const engine = makeFakeEngine()
    const config = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => NOW,
    }
    const resolver = {
        resolve: vi.fn(
            (
                _c: unknown,
                refs: readonly { name: string; secretRef: string }[],
                _proofs?: Readonly<Record<string, string>>
            ) =>
                Effect.succeed({
                    ok: true as const,
                    env: Object.fromEntries(
                        refs.map((ref) => [ref.name, `value-${ref.secretRef}`])
                    ),
                })
        ),
    }
    const service = new RuntimeAppSidecarsService.live({
        now: () => NOW,
        env: {},
    })
    const context = {
        request: requestWithToken(
            token(options.scopes, options.tokenOverrides)
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppSidecarsRepository, repo),
                Context.add(ProcessEnginePort, engine),
                Context.add(RuntimeAppG04Config, config),
                Context.add(RuntimeAppSidecarEnvResolver, resolver as never),
                Context.add(RuntimeAppSidecarsService, service)
            )
        ),
    }
    return { context, repo, engine, resolver }
}

function makePortsMemoryRepo() {
    const state = {
        rows: [] as RuntimePortPublicationRecord[],
        audits: [] as { action: string; outcome: string }[],
        used: new Set<number>(),
    }
    const inScope = (row: RuntimePortPublicationRecord, c: typeof claims) =>
        row.organizationId === c.organizationId &&
        row.serviceId === c.serviceId &&
        row.deploymentId === c.deploymentId &&
        row.workloadId === c.sub
    const repo: RuntimeAppPortsRepositoryShape & { state: typeof state } = {
        state,
        listPublications(c) {
            return Promise.resolve(
                state.rows.filter((row) => inScope(row, c))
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
            state.rows.push(row)
            return Promise.resolve(row)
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
                updatedAt: patch.updatedAt ?? NOW,
            } as RuntimePortPublicationRecord
            state.rows[index] = next
            return Promise.resolve(next)
        },
        countActivePublications(c) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        ['allocated', 'exposed', 'refused'].includes(
                            row.status
                        )
                ).length
            )
        },
        countPublicationsSince() {
            return Promise.resolve(0)
        },
        findUsedPorts(input) {
            return Promise.resolve(
                [...state.used].filter(
                    (port) =>
                        port >= input.rangeStart && port <= input.rangeEnd
                )
            )
        },
        listExpiredPublications() {
            return Promise.resolve([])
        },
        findOwnedSidecarRef() {
            return Promise.resolve(null)
        },
        findOwnedProcessRef() {
            return Promise.resolve(null)
        },
        recordAudit(event) {
            state.audits.push({
                action: event.action,
                outcome: event.outcome,
            })
            return Promise.resolve()
        },
    }
    return repo
}

function makePortsContext(
    options: {
        readonly repo?: ReturnType<typeof makePortsMemoryRepo>
        readonly scopes?: readonly string[]
        readonly headers?: Record<string, string>
        readonly tokenOverrides?: Partial<WorkloadAssertionInput>
    } = {}
) {
    const repo = options.repo ?? makePortsMemoryRepo()
    const leases = new Map<string, RuntimePortLeaseRecord>()
    const leaseService: RuntimeAppPortLeasesServiceShape = {
        allocatePortLease(c, input) {
            if (repo.state.used.has(input.port)) {
                return Effect.fail(
                    new RuntimeAppG03ConflictError(
                        'port_lease_conflict',
                        'Port lease conflict'
                    )
                )
            }
            repo.state.used.add(input.port)
            const row: RuntimePortLeaseRecord = {
                id: randomUUID(),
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
                createdAt: NOW,
                updatedAt: NOW,
            }
            leases.set(row.id, row)
            return Effect.succeed(row)
        },
        releasePortLease(c, id) {
            const lease = leases.get(id)
            if (lease === undefined) {
                return Effect.fail(
                    new RuntimeAppG03NotFoundError(
                        'port_lease_not_found',
                        'Port lease not found'
                    )
                )
            }
            repo.state.used.delete(lease.port)
            return Effect.succeed({
                ...lease,
                status: 'released' as const,
                releasedAt: NOW,
                updatedAt: NOW,
            })
        },
        gcPortLeases() {
            return Effect.succeed([])
        },
        findNodeConflicts() {
            return Effect.succeed(false)
        },
    }
    const exposure: RuntimeAppPortExposurePortShape = {
        expose(input) {
            return Promise.resolve({
                ok: true,
                provider: 'test-ingress',
                routeId: randomUUID(),
                routeName: `route-${String(input.publication.publicPort)}`,
            })
        },
        revoke() {
            return Promise.resolve({ ok: true })
        },
    }
    const service = new RuntimeAppPortsService.live({
        now: () => NOW,
        env: {
            RUNTIME_APP_PUBLIC_PORT_POOL_START: '20000',
            RUNTIME_APP_PUBLIC_PORT_POOL_END: '20002',
            RUNTIME_APP_PUBLIC_HOST: 'apps.example.com',
        },
    })
    const context = {
        request: requestWithToken(
            token(options.scopes, options.tokenOverrides),
            options.headers
        ),
        ...effectContext(
            Context.empty().pipe(
                Context.add(PlatformSecret, {
                    get: () => Effect.succeed(SECRET),
                    accepted: () => Effect.succeed([SECRET]),
                }),
                Context.add(RuntimeAppPortsRepository, repo),
                Context.add(RuntimeAppPortLeasesService, leaseService),
                Context.add(RuntimeAppPortExposurePort, exposure),
                Context.add(RuntimeAppPortsService, service)
            )
        ),
    }
    return { context, repo }
}

const sidecarsController = new RuntimeAppSidecarsController()
const portsController = new RuntimeAppPortsController()

describe('sidecar and port controllers', () => {
    it('serves sidecar create/list/get/logs/start/stop/remove through contract routes', async () => {
        const h = makeSidecarContext()
        const created = await callProcedure<{ id: string; status: string }>(
            sidecarsController.sidecarsCreate(),
            {
                name: 'cache',
                image: G04_TEST_IMAGE,
                command: ['node', 'sidecar.js'],
            },
            h.context
        )
        expect(created.status).toBe('running')

        const listed = await callProcedure<{
            sidecars: unknown[]
            quota: {
                maxSidecars: number
                active: number
            }
        }>(sidecarsController.sidecarsList(), {}, h.context)
        expect(listed.sidecars).toHaveLength(1)
        expect(listed.quota).toEqual({ maxSidecars: 4, active: 1 })

        const got = await callProcedure<{ id: string; health?: unknown }>(
            sidecarsController.sidecarsGet(),
            { params: { sidecarId: created.id } },
            h.context
        )
        expect(got.id).toBe(created.id)
        expect(got.health).toMatchObject({ source: 'engine' })

        const logs = await callProcedure<{ lines: unknown[] }>(
            sidecarsController.sidecarsLogs(),
            {
                params: { sidecarId: created.id },
                query: { tail: 10, limit: 10 },
            },
            h.context
        )
        expect(logs.lines).toEqual([])

        const stopped = await callProcedure<{ status: string }>(
            sidecarsController.sidecarsStop(),
            { params: { sidecarId: created.id } },
            h.context
        )
        expect(stopped.status).toBe('stopped')

        const started = await callProcedure<{
            status: string
            restartCount: number
        }>(
            sidecarsController.sidecarsStart(),
            { params: { sidecarId: created.id } },
            h.context
        )
        expect(started).toMatchObject({ status: 'running', restartCount: 1 })

        const removed = await callProcedure<{ removed: boolean }>(
            sidecarsController.sidecarsRemove(),
            { params: { sidecarId: created.id } },
            h.context
        )
        expect(removed).toEqual({ removed: true })
    })

    it('accepts sidecar envRefProofs on create and start body without leaking them', async () => {
        const h = makeSidecarContext()
        const createProof = 'v1.create-step-up-proof'
        const created = await callProcedure<{
            id: string
            status: string
            spec: { envRefs?: unknown[] }
        }>(
            sidecarsController.sidecarsCreate(),
            {
                name: 'secret-cache',
                image: G04_TEST_IMAGE,
                command: ['node', 'sidecar.js'],
                envRefs: [
                    {
                        name: 'DATABASE_URL',
                        secretRef: 'platform-secret:DATABASE_URL',
                    },
                ],
                envRefProofs: { DATABASE_URL: createProof },
            },
            h.context
        )
        expect(created.status).toBe('running')
        expect(created.spec.envRefs).toEqual([
            {
                name: 'DATABASE_URL',
                secretRef: 'platform-secret:DATABASE_URL',
            },
        ])
        expect(h.resolver.resolve).toHaveBeenLastCalledWith(
            expect.anything(),
            [
                {
                    name: 'DATABASE_URL',
                    secretRef: 'platform-secret:DATABASE_URL',
                },
            ],
            { DATABASE_URL: createProof }
        )
        const createdJson = JSON.stringify(created)
        expect(createdJson).not.toContain(createProof)
        expect(createdJson).not.toContain('value-platform-secret')
        await callProcedure(
            sidecarsController.sidecarsStop(),
            { params: { sidecarId: created.id } },
            h.context
        )
        const startProof = 'v1.start-step-up-proof'
        const started = await callProcedure<{ status: string }>(
            sidecarsController.sidecarsStart(),
            {
                params: { sidecarId: created.id },
                body: { envRefProofs: { DATABASE_URL: startProof } },
            },
            h.context
        )
        expect(started.status).toBe('running')
        expect(h.resolver.resolve).toHaveBeenLastCalledWith(
            expect.anything(),
            [
                {
                    name: 'DATABASE_URL',
                    secretRef: 'platform-secret:DATABASE_URL',
                },
            ],
            { DATABASE_URL: startProof }
        )
        const startedJson = JSON.stringify(started)
        expect(startedJson).not.toContain(startProof)
        expect(startedJson).not.toContain('value-platform-secret')
        expect(JSON.stringify(h.repo.state.rows[0]!.spec)).not.toContain(
            startProof
        )
    })

    it('enforces sidecar scopes and maps foreign/missing sidecar to 404', async () => {
        const readOnly = makeSidecarContext({ scopes: ['sidecars.read'] })
        const denied = await callProcedure(
            sidecarsController.sidecarsCreate(),
            {
                name: 'cache',
                image: G04_TEST_IMAGE,
                command: ['node', 'sidecar.js'],
            },
            readOnly.context
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })

        const sharedRepo = makeSidecarMemoryRepo()
        const owner = makeSidecarContext({ repo: sharedRepo })
        const created = await callProcedure<{ id: string }>(
            sidecarsController.sidecarsCreate(),
            {
                name: 'cache',
                image: G04_TEST_IMAGE,
                command: ['node', 'sidecar.js'],
            },
            owner.context
        )
        const foreignOwner = makeSidecarContext({
            repo: sharedRepo,
            tokenOverrides: { organizationId: 'other-org' },
        })
        const foreign = await callProcedure(
            sidecarsController.sidecarsGet(),
            { params: { sidecarId: created.id } },
            foreignOwner.context
        ).catch((error: unknown) => error)
        expect(foreign).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'sidecar_not_found' },
        })

        const missing = await callProcedure(
            sidecarsController.sidecarsGet(),
            { params: { sidecarId: '77777777-7777-4777-8777-777777777777' } },
            owner.context
        ).catch((error: unknown) => error)
        expect(missing).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'sidecar_not_found' },
        })
    })

    it('serves port list/allocate/expose/release with idempotency header and scopes', async () => {
        const h = makePortsContext({
            headers: { 'idempotency-key': 'idem-replay' },
        })
        const listed = await callProcedure<{
            publications: unknown[]
            quota: { maxActive: number; active: number }
        }>(portsController.networkPortsList(), {}, h.context)
        expect(listed.publications).toEqual([])
        expect(listed.quota).toEqual({ maxActive: 5, active: 0 })

        const first = await callProcedure<{
            id: string
            publicPort: number
            status: string
        }>(
            portsController.networkPortAllocate(),
            { targetPort: 8080, protocol: 'tcp', ttlSeconds: 120 },
            h.context
        )
        expect(first).toMatchObject({
            publicPort: 20000,
            status: 'allocated',
        })

        const replay = await callProcedure<{ id: string }>(
            portsController.networkPortAllocate(),
            { targetPort: 8080, protocol: 'tcp', ttlSeconds: 120 },
            h.context
        )
        expect(replay.id).toBe(first.id)

        const exposed = await callProcedure<{
            status: string
            ingress: { provider: string | null }
        }>(
            portsController.networkPortExpose(),
            { params: { publicationId: first.id }, body: {} },
            h.context
        )
        expect(exposed.status).toBe('exposed')
        expect(exposed.ingress.provider).toBe('test-ingress')

        const released = await callProcedure<{ status: string }>(
            portsController.networkPortRelease(),
            { params: { publicationId: first.id } },
            h.context
        )
        expect(released.status).toBe('released')
    })

    it('enforces port manage scope, maps idempotency conflicts and foreign publications 404', async () => {
        const readOnly = makePortsContext({ scopes: ['network.read'] })
        const denied = await callProcedure(
            portsController.networkPortAllocate(),
            { targetPort: 8080 },
            readOnly.context
        ).catch((error: unknown) => error)
        expect(denied).toMatchObject({
            code: 'PERMISSION_DENIED',
            data: { statusCode: 403, details: { reason: 'scope_missing' } },
        })

        const sharedRepo = makePortsMemoryRepo()
        const owner = makePortsContext({
            repo: sharedRepo,
            headers: { 'idempotency-key': 'idem-1' },
        })
        const first = await callProcedure<{ id: string }>(
            portsController.networkPortAllocate(),
            { targetPort: 8080 },
            owner.context
        )
        const conflict = await callProcedure(
            portsController.networkPortAllocate(),
            { targetPort: 9090 },
            owner.context
        ).catch((error: unknown) => error)
        expect(conflict).toMatchObject({
            code: 'CONFLICT',
            data: { statusCode: 409, reason: 'idempotency_conflict' },
        })

        const foreign = makePortsContext({
            repo: sharedRepo,
            tokenOverrides: { organizationId: 'other-org' },
        })
        const deniedForeign = await callProcedure(
            portsController.networkPortExpose(),
            { params: { publicationId: first.id }, body: {} },
            foreign.context
        ).catch((error: unknown) => error)
        expect(deniedForeign).toMatchObject({
            code: 'NOT_FOUND',
            data: { statusCode: 404, reason: 'port_publication_not_found' },
        })
    })
})
