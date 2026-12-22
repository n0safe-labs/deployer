import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    makeFakeEngine,
    testClaims,
    type FakeEngine,
} from './runtime-app.g04.test-helpers'
import { RuntimeAppSidecarEnvResolver } from './runtime-app.sidecars.env'
import {
    RuntimeAppSidecarsRepository,
    type RuntimeAppSidecarParentProcessRef,
    type RuntimeAppSidecarWorkloadPolicySnapshot,
    type RuntimeAppSidecarsRepositoryShape,
} from './runtime-app.sidecars.repository'
import {
    RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES,
    RUNTIME_SIDECAR_DEFAULT_NANO_CPUS,
    sidecarContainerNameFor,
    type RuntimeAppSidecarPatch,
    type RuntimeAppSidecarRecord,
} from './runtime-app.sidecars.rules'
import {
    RuntimeAppSidecarsService,
    type RuntimeAppSidecarsServiceOptions,
} from './runtime-app.sidecars.service'

import type { RuntimeAppG04AuditEvent } from './runtime-app.g04.rules'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const claims = testClaims({
    scopes: [
        'sidecars.read',
        'sidecars.manage',
        'network.read',
        'network.manage',
    ],
})

type MemorySidecarState = {
    rows: RuntimeAppSidecarRecord[]
    audits: RuntimeAppG04AuditEvent[]
    parents: {
        readonly owner: {
            organizationId: string
            serviceId: string
            deploymentId: string
            workloadId: string
        }
        readonly ref: RuntimeAppSidecarParentProcessRef
    }[]
    policy: RuntimeAppSidecarWorkloadPolicySnapshot
}

function makeMemorySidecarRepo() {
    const state: MemorySidecarState = {
        rows: [],
        audits: [],
        parents: [],
        policy: { base: null, hardening: null },
    }
    const inScope = (
        row: {
            organizationId: string
            serviceId: string
            deploymentId: string
            workloadId: string
        },
        c: typeof claims
    ) =>
        row.organizationId === c.organizationId &&
        row.serviceId === c.serviceId &&
        row.deploymentId === c.deploymentId &&
        row.workloadId === c.sub
    const repo: RuntimeAppSidecarsRepositoryShape & {
        state: MemorySidecarState
    } = {
        state,
        listSidecars(c) {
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
        findSidecar(c, sidecarId) {
            return Promise.resolve(
                state.rows.find(
                    (row) => inScope(row, c) && row.id === sidecarId
                ) ?? null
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
        countCreatesSince(c, since) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        inScope(row, c) &&
                        row.createdAt.getTime() >= since.getTime()
                ).length
            )
        },
        insertSidecar(row) {
            if (
                state.rows.some(
                    (existing) =>
                        existing.organizationId === row.organizationId &&
                        existing.serviceId === row.serviceId &&
                        existing.deploymentId === row.deploymentId &&
                        existing.workloadId === row.workloadId &&
                        existing.name === row.name
                )
            ) {
                throw new Error('unique conflict')
            }
            state.rows.push(row)
            return Promise.resolve(row)
        },
        updateSidecar(c, sidecarId, patch: RuntimeAppSidecarPatch) {
            const index = state.rows.findIndex(
                (row) => inScope(row, c) && row.id === sidecarId
            )
            if (index < 0) return Promise.resolve(null)
            const current = state.rows[index]
            if (current === undefined) return Promise.resolve(null)
            const next = {
                ...current,
                ...patch,
                updatedAt: patch.updatedAt ?? new Date(),
            } as RuntimeAppSidecarRecord
            state.rows[index] = next
            return Promise.resolve(next)
        },
        findParentProcess(c, processId) {
            return Promise.resolve(
                state.parents.find(
                    (entry) =>
                        entry.owner.organizationId === c.organizationId &&
                        entry.owner.serviceId === c.serviceId &&
                        entry.owner.deploymentId === c.deploymentId &&
                        entry.owner.workloadId === c.sub &&
                        entry.ref.id === processId
                )?.ref ?? null
            )
        },
        getWorkloadPolicy() {
            return Promise.resolve(state.policy)
        },
        listExpiredSidecars(now) {
            return Promise.resolve(
                state.rows.filter(
                    (row) =>
                        (row.status === 'starting' ||
                            row.status === 'running') &&
                        row.expiresAt !== null &&
                        row.expiresAt.getTime() <= now.getTime()
                )
            )
        },
        recordAudit(event) {
            state.audits.push(event)
            return Promise.resolve()
        },
    }
    return repo
}

function makeHarness(
    options: {
        readonly env?: Record<string, string>
        readonly config?: Partial<RuntimeAppG04ConfigShape>
        readonly serviceOptions?: Partial<RuntimeAppSidecarsServiceOptions>
        readonly resolver?: {
            resolve: (
                scopedClaims: typeof claims,
                refs: readonly { name: string; secretRef: string }[],
                proofs?: Readonly<Record<string, string>>
            ) => Effect.Effect<
                | { ok: true; env: Record<string, string> }
                | {
                      ok: false
                      refusal: {
                          code: 'secret_binding_unavailable'
                          dependency: string
                          manualPath: string
                          message: string
                          unavailable?: boolean
                      }
                  }
            >
        }
    } = {}
) {
    const repo = makeMemorySidecarRepo()
    const engine: FakeEngine = makeFakeEngine()
    let now = NOW
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => now,
        ...options.config,
    }
    const resolver = options.resolver ?? {
        resolve: vi.fn(
            (
                _c: unknown,
                refs: readonly { name: string; secretRef: string }[]
            ) =>
                Effect.succeed({
                    ok: true as const,
                    env: Object.fromEntries(
                        refs.map((ref) => [
                            ref.name,
                            `resolved-${ref.secretRef}`,
                        ])
                    ),
                })
        ),
    }
    const service = new RuntimeAppSidecarsService.live({
        now: () => now,
        env: options.env ?? {},
        ...options.serviceOptions,
    })
    const context = Context.empty().pipe(
        Context.add(RuntimeAppSidecarsRepository, repo),
        Context.add(ProcessEnginePort, engine),
        Context.add(RuntimeAppG04Config, config),
        Context.add(RuntimeAppSidecarEnvResolver, resolver as never)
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
        engine,
        service,
        resolver,
        now: () => now,
        setNow: (d: Date) => {
            now = d
        },
        run,
        runExit,
    }
}

function sidecarInput(overrides: Record<string, unknown> = {}) {
    return {
        image: G04_TEST_IMAGE,
        command: ['node', 'sidecar.js'],
        ...overrides,
    }
}

describe('sidecar service', () => {
    it('creates a hardened sidecar with resolved env refs not persisted and audits', async () => {
        const h = makeHarness()
        const created = await h.run(
            h.service.createSidecar(
                claims,
                sidecarInput({
                    name: 'cache',
                    env: { LOG_LEVEL: 'info' },
                    envRefs: [
                        { name: 'REDIS_PASSWORD', secretRef: 'secret:redis' },
                    ],
                    ports: [{ port: 6379, protocol: 'tcp' }],
                    resources: { pidsLimit: 64 },
                })
            )
        )
        expect(created).toMatchObject({
            serviceId: claims.serviceId,
            workloadId: claims.sub,
            name: 'cache',
            status: 'running',
            containerId: 'container_1',
            restartCount: 0,
            pidsLimit: 64,
            memoryBytes: RUNTIME_SIDECAR_DEFAULT_MEMORY_BYTES,
            nanoCpus: RUNTIME_SIDECAR_DEFAULT_NANO_CPUS,
        })
        expect(created.spec).toMatchObject({
            envRefs: [{ name: 'REDIS_PASSWORD', secretRef: 'secret:redis' }],
            restartPolicy: 'no',
        })
        expect(created.ownershipLabels).toMatchObject({
            'deployer.managed': 'true',
            'deployer.managed_reason': 'runtime_app_sidecar',
            'deployer.sidecar': 'true',
            'deployer.workload_id': claims.sub,
            'deployer.service_id': claims.serviceId,
            'deployer.deployment_id': claims.deploymentId,
            'deployer.organization_id': claims.organizationId,
        })
        expect(created.ownershipLabels['deployer.child']).toBeUndefined()

        const engineSpec = h.engine.createInputs[0]!.spec as {
            User: string
            Env: string[]
            Labels: Record<string, string>
            HostConfig: Record<string, unknown>
        }
        expect(engineSpec.User).toBe('1000:1000')
        expect(engineSpec.Env).toContain('LOG_LEVEL=info')
        expect(engineSpec.Env).toContain('REDIS_PASSWORD=resolved-secret:redis')
        expect(engineSpec.HostConfig).toMatchObject({
            CapDrop: ['ALL'],
            SecurityOpt: ['no-new-privileges=true'],
            ReadonlyRootfs: true,
            Privileged: false,
            PublishAllPorts: false,
            PortBindings: {},
            NetworkMode: 'deployer-svc-11111111-1111-4111-8111-111111111111',
        })
        expect(engineSpec.Labels['deployer.sidecar']).toBe('true')
        expect(engineSpec.Labels['deployer.child']).toBeUndefined()

        const stored = h.repo.state.rows[0]!
        expect(JSON.stringify(stored.spec)).not.toContain('resolved-secret')
        expect(JSON.stringify(h.repo.state.audits)).not.toContain(
            'resolved-secret'
        )
        expect(h.repo.state.audits).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    action: 'sidecars.create',
                    outcome: 'allowed',
                    resourceId: created.id,
                }),
            ])
        )
        expect(h.engine.createInputs[0]!.name).toBe(
            sidecarContainerNameFor(claims.sub, 'cache')
        )
    })

    it('lists, gets, stops, starts, streams redacted logs and removes with audits', async () => {
        const h = makeHarness()
        const created = await h.run(
            h.service.createSidecar(claims, sidecarInput({ name: 'worker' }))
        )
        const listed = await h.run(h.service.listSidecars(claims))
        expect(listed.sidecars).toHaveLength(1)
        expect(listed.quota).toEqual({ maxSidecars: 4, active: 1 })

        const container = h.engine.containers.get('container_1')!
        container.health = 'unhealthy'
        const got = await h.run(h.service.getSidecar(claims, created.id))
        expect(got.health).toMatchObject({
            status: 'unhealthy',
            source: 'engine',
        })

        const stopped = await h.run(h.service.stopSidecar(claims, created.id))
        expect(stopped.status).toBe('stopped')
        expect(stopped.containerId).toBeNull()
        expect(stopped.stoppedAt).not.toBeNull()
        expect(h.engine.signalInputs).toEqual([
            { containerId: 'container_1', signal: 'SIGTERM' },
        ])
        const stoppedAgain = await h.run(
            h.service.stopSidecar(claims, created.id)
        )
        expect(stoppedAgain.status).toBe('stopped')

        const started = await h.run(h.service.startSidecar(claims, created.id))
        expect(started.status).toBe('running')
        expect(started.containerId).not.toBeNull()
        expect(started.restartCount).toBe(1)
        expect(started.stoppedAt).toBeNull()

        h.engine.logs = [
            {
                at: new Date('2026-01-05T00:00:01.000Z'),
                stream: 'stdout',
                text: 'starting sidecar',
            },
            {
                at: new Date('2026-01-05T00:00:02.000Z'),
                stream: 'stderr',
                text: 'token=ghp_0123456789abcdef',
            },
        ]
        const logs = await h.run(
            h.service.logsSidecar(claims, created.id, { tail: 10, limit: 10 })
        )
        expect(logs.lines).toHaveLength(2)
        expect(logs.lines[0]).toMatchObject({
            sidecarId: created.id,
            stream: 'stdout',
            message: 'starting sidecar',
            level: 'info',
        })
        expect(logs.lines[1]!.message).toContain('[REDACTED')
        expect(logs.lines[1]!.message).not.toContain('ghp_0123456789abcdef')
        const after = logs.lines[0]!.id
        const afterLogs = await h.run(
            h.service.logsSidecar(claims, created.id, { after, limit: 10 })
        )
        expect(afterLogs.lines).toHaveLength(1)

        h.engine.failLogs = true
        const logsFailed = await h.runExit(
            h.service.logsSidecar(claims, created.id, {})
        )
        expect(logsFailed.ok).toBe(false)
        if (!logsFailed.ok) {
            expect(logsFailed.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
            expect(
                (logsFailed.error).reason
            ).toBe('process_engine_unavailable')
        }

        const removed = await h.run(h.service.removeSidecar(claims, created.id))
        expect(removed).toEqual({ removed: true })
        expect(h.repo.state.rows[0]!.status).toBe('removed')
        expect(h.repo.state.rows[0]!.removedAt).not.toBeNull()
        const removedAgain = await h.run(
            h.service.removeSidecar(claims, created.id)
        )
        expect(removedAgain).toEqual({ removed: true })

        const actions = h.repo.state.audits.map((audit) => audit.action)
        for (const action of [
            'sidecars.create',
            'sidecars.list',
            'sidecars.get',
            'sidecars.stop',
            'sidecars.start',
            'sidecars.logs',
            'sidecars.remove',
        ]) {
            expect(actions).toContain(action)
        }
    })

    it('enforces cross-tenant ownership and parent ownership', async () => {
        const h = makeHarness()
        const created = await h.run(
            h.service.createSidecar(claims, sidecarInput({ name: 'owned' }))
        )
        const foreignClaims = testClaims({ organizationId: 'other-org' })
        const foreignGet = await h.runExit(
            h.service.getSidecar(foreignClaims, created.id)
        )
        expect(foreignGet.ok).toBe(false)
        if (!foreignGet.ok) {
            expect(foreignGet.error).toBeInstanceOf(RuntimeAppG03NotFoundError)
            expect(
                (foreignGet.error).reason
            ).toBe('sidecar_not_found')
        }
        const foreignList = await h.run(h.service.listSidecars(foreignClaims))
        expect(foreignList.sidecars).toHaveLength(0)

        const missingParent = await h.runExit(
            h.service.createSidecar(
                claims,
                sidecarInput({
                    name: 'with-parent',
                    parentProcessId: '00000000-0000-4000-8000-000000000099',
                })
            )
        )
        expect(missingParent.ok).toBe(false)
        if (!missingParent.ok) {
            expect(missingParent.error).toBeInstanceOf(
                RuntimeAppG03NotFoundError
            )
            expect(
                (missingParent.error).reason
            ).toBe('process_not_found')
        }
        const parentId = '00000000-0000-4000-8000-000000000010'
        h.repo.state.parents.push({
            owner: {
                organizationId: claims.organizationId,
                serviceId: claims.serviceId,
                deploymentId: claims.deploymentId,
                workloadId: claims.sub,
            },
            ref: {
                id: parentId,
                name: 'parent',
                status: 'running',
                containerId: 'parent-container',
                nodeId: claims.node,
            },
        })
        const withParent = await h.run(
            h.service.createSidecar(
                claims,
                sidecarInput({ name: 'with-parent', parentProcessId: parentId })
            )
        )
        expect(withParent.parentProcessId).toBe(parentId)
    })

    it('enforces quota, rate limit and duplicate name conflicts', async () => {
        const quotaHarness = makeHarness({
            env: { RUNTIME_APP_SIDECAR_MAX_PER_WORKLOAD: '1' },
        })
        await quotaHarness.run(
            quotaHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'one' })
            )
        )
        const quota = await quotaHarness.runExit(
            quotaHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'two' })
            )
        )
        expect(quota.ok).toBe(false)
        if (!quota.ok) {
            expect(quota.error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
            expect(
                (quota.error).reason
            ).toBe('quota_exceeded')
        }

        const rateHarness = makeHarness({
            env: { RUNTIME_APP_SIDECAR_CREATE_RATE_LIMIT_PER_MINUTE: '1' },
        })
        await rateHarness.run(
            rateHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'first' })
            )
        )
        const rate = await rateHarness.runExit(
            rateHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'second' })
            )
        )
        expect(rate.ok).toBe(false)
        if (!rate.ok) {
            expect(rate.error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
            expect((rate.error).reason).toBe(
                'rate_limit_exceeded'
            )
        }

        const conflictHarness = makeHarness()
        await conflictHarness.run(
            conflictHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'same' })
            )
        )
        const conflict = await conflictHarness.runExit(
            conflictHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'same' })
            )
        )
        expect(conflict.ok).toBe(false)
        if (!conflict.ok) {
            expect(conflict.error).toBeInstanceOf(RuntimeAppG03ConflictError)
            expect((conflict.error).reason).toBe(
                'sidecar_name_conflict'
            )
        }
    })

    it('persists failed status on engine failure and refuses unavailable env refs', async () => {
        const h = makeHarness()
        h.engine.failCreate = true
        const failed = await h.runExit(
            h.service.createSidecar(claims, sidecarInput({ name: 'broken' }))
        )
        expect(failed.ok).toBe(false)
        if (!failed.ok) {
            expect(failed.error).toBeInstanceOf(RuntimeAppG03UnavailableError)
            expect((failed.error).reason).toBe(
                'process_engine_unavailable'
            )
        }
        expect(h.repo.state.rows[0]).toMatchObject({
            status: 'failed',
            lastError: 'process_engine_unavailable',
        })
        expect(
            h.repo.state.audits.some(
                (audit) =>
                    audit.action === 'sidecars.create' &&
                    audit.outcome === 'failed'
            )
        ).toBe(true)

        let resolvedCalled = false
        const refusing = makeHarness({
            resolver: {
                resolve: () => {
                    resolvedCalled = true
                    return Effect.succeed({
                        ok: false as const,
                        refusal: {
                            code: 'secret_binding_unavailable' as const,
                            dependency: 'platform-secrets',
                            manualPath: 'Operator settings → Secrets',
                            message: 'secret unavailable',
                        },
                    })
                },
            },
        })
        const refused = await refusing.runExit(
            refusing.service.createSidecar(
                claims,
                sidecarInput({
                    name: 'needs-secret',
                    envRefs: [{ name: 'API_TOKEN', secretRef: 'secret:api' }],
                })
            )
        )
        expect(resolvedCalled).toBe(true)
        expect(refused.ok).toBe(false)
        if (!refused.ok) {
            expect(refused.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            const err = refused.error
            expect(err.reason).toBe('secret_binding_unavailable')
            expect(err.details).toMatchObject({
                dependency: 'platform-secrets',
                manualPath: 'Operator settings → Secrets',
            })
        }
        expect(refusing.repo.state.rows).toHaveLength(0)
    })

    it('refuses start on removed and quota and stop missing container honestly', async () => {
        const h = makeHarness()
        const created = await h.run(
            h.service.createSidecar(claims, sidecarInput({ name: 'temp' }))
        )
        h.engine.failSignal = true
        const stopFailed = await h.runExit(
            h.service.stopSidecar(claims, created.id)
        )
        expect(stopFailed.ok).toBe(false)
        if (!stopFailed.ok) {
            expect(stopFailed.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
        }
        h.engine.failSignal = false
        await h.run(h.service.removeSidecar(claims, created.id))
        const startRemoved = await h.runExit(
            h.service.startSidecar(claims, created.id)
        )
        expect(startRemoved.ok).toBe(false)
        if (!startRemoved.ok) {
            expect(startRemoved.error).toBeInstanceOf(
                RuntimeAppG03PreconditionError
            )
            expect(
                (startRemoved.error).reason
            ).toBe('sidecar_removed')
        }

        const missingStopHarness = makeHarness()
        const second = await missingStopHarness.run(
            missingStopHarness.service.createSidecar(
                claims,
                sidecarInput({ name: 'gone' })
            )
        )
        missingStopHarness.engine.containers.delete('container_1')
        const missingStop = await missingStopHarness.run(
            missingStopHarness.service.stopSidecar(claims, second.id)
        )
        expect(missingStop.status).toBe('stopped')
        expect(missingStop.lastError).toBe('container_missing')
        expect(missingStop.containerId).toBeNull()
    })
})
