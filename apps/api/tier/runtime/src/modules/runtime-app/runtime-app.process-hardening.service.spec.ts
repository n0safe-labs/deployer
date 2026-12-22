import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { runtimeAppProcessHardeningPolicies } from '@deployer/schema/global/runtime/runtime-app-process-hardening'
import { runtimeAppProcessPolicies } from '@deployer/schema/global/runtime/runtime-app-processes'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03InvalidArgumentError,
    RuntimeAppG03NotFoundError,
    RuntimeAppG03PreconditionError,
    RuntimeAppG03QuotaExceededError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import { RuntimeAppG04Config } from './runtime-app.g04.config'
import { ProcessEnginePort } from './runtime-app.g04.engine'
import { RuntimeAppG04Repository } from './runtime-app.g04.repository'
import {
    DEFAULT_G04_CONFIG,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    makeFakeCosignEnforcePort,
    makeFakeEgressDefaultDenyPort,
    makeFakeEngine,
    makeFakeProcessApprovalPort,
    makeMemoryG04Repository,
    testClaims,
    type FakeEngine,
    type MemoryG04Repository,
} from './runtime-app.g04.test-helpers'
import {
    RuntimeAppProcessPolicyRepository,
    defaultProcessPolicyRecord,
    makeMemoryProcessPolicyRepository,
    type MemoryProcessPolicyRepository,
    type RuntimeAppProcessPolicyRecord,
} from './runtime-app.process-policy.repository'
import { RuntimeAppCosignEnforcePort } from './runtime-app.process-cosign.port'
import { RuntimeAppEgressDefaultDenyPort } from './runtime-app.process-egress.port'
import { RuntimeAppProcessApprovalPort } from './runtime-app.process-approval.port'
import { RuntimeAppProcessesService } from './runtime-app.processes.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const claims = testClaims()

function keyOf(value: typeof claims): string {
    return `${value.organizationId}:${value.serviceId}:${value.deploymentId}:${value.sub}`
}

function makeHarness(options: { readonly withPolicyRepo?: boolean } = {}) {
    const repo = makeMemoryG04Repository()
    const engine = makeFakeEngine()
    let now = NOW
    const policyRepo =
        options.withPolicyRepo === false
            ? undefined
            : makeMemoryProcessPolicyRepository({ now: () => now })
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => now,
    }
    let context = Context.empty().pipe(
        Context.add(RuntimeAppG04Repository, repo),
        Context.add(ProcessEnginePort, engine),
        Context.add(RuntimeAppG04Config, config),
        Context.add(
            RuntimeAppCosignEnforcePort,
            makeFakeCosignEnforcePort().shape
        ),
        Context.add(
            RuntimeAppEgressDefaultDenyPort,
            makeFakeEgressDefaultDenyPort().shape
        ),
        Context.add(
            RuntimeAppProcessApprovalPort,
            makeFakeProcessApprovalPort().shape
        )
    )
    if (policyRepo !== undefined) {
        context = context.pipe(
            Context.add(RuntimeAppProcessPolicyRepository, policyRepo)
        )
    }
    const service = new RuntimeAppProcessesService.live({ now: () => now })
    const provide = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
        Effect.runPromise(
            (effect as Effect.Effect<A, E, never>).pipe(
                Effect.provide(context as never)
            )
        )
    const run = <A, E>(effect: Effect.Effect<A, E, unknown>) => provide(effect)
    const runExit = async <A, E>(effect: Effect.Effect<A, E, unknown>) => {
        try {
            return { ok: true as const, value: await provide(effect) }
        } catch (error) {
            return { ok: false as const, error: error as E }
        }
    }
    return {
        repo,
        engine,
        policyRepo,
        config,
        service,
        setNow: (date: Date) => {
            now = date
        },
        run,
        runExit,
    }
}

type Harness = ReturnType<typeof makeHarness>

function seedPolicy(
    h: Harness,
    overrides: Partial<RuntimeAppProcessPolicyRecord>,
    target = claims
): void {
    const policyRepo = h.policyRepo
    if (policyRepo === undefined) throw new Error('policy repo missing')
    policyRepo.state.policies.set(keyOf(target), {
        ...defaultProcessPolicyRecord(),
        ...overrides,
    })
}

async function createWorker(
    h: Harness,
    overrides: Record<string, unknown> = {}
) {
    return h.run(
        h.service.createProcess(claims, {
            name: 'worker',
            image: G04_TEST_IMAGE,
            command: ['node', 'worker.js'],
            ...overrides,
        })
    )
}

describe('H02 process policy repository semantics through the service', () => {
    it('reads defaults, updates with optimistic revision, audits and isolates tenants', async () => {
        const h = makeHarness()
        const policyRepo = h.policyRepo!
        const initial = await h.run(h.service.getPolicy(claims))
        expect(initial).toMatchObject({
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
            revision: 1,
        })
        expect(policyRepo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.policy.get',
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    actorId: claims.sub,
                    origin: claims.act,
                    nodeId: claims.node,
                }),
            })
        )

        const updated = await h.run(
            h.service.updatePolicy(claims, {
                maxChildren: 3,
                runAsUid: 2000,
                runAsGid: 2000,
                taskCommandAllowlist: ['node', 'echo'],
                revision: 1,
            })
        )
        expect(updated).toMatchObject({
            maxChildren: 3,
            runAsUid: 2000,
            runAsGid: 2000,
            taskCommandAllowlist: ['node', 'echo'],
            revision: 2,
        })
        expect(policyRepo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.policy.update',
                outcome: 'allowed',
                metadata: expect.objectContaining({
                    actorId: claims.sub,
                    revision: 2,
                }),
            })
        )

        const stale = await h.runExit(
            h.service.updatePolicy(claims, {
                maxChildren: 4,
                revision: 1,
            })
        )
        expect(stale.ok).toBe(false)
        if (!stale.ok) {
            expect(stale.error).toBeInstanceOf(RuntimeAppG03ConflictError)
            expect(stale.error.reason).toBe('row_version_conflict')
        }
        expect(
            policyRepo.state.audits.some(
                (audit) =>
                    audit.action === 'processes.policy.update' &&
                    audit.outcome === 'denied' &&
                    audit.reason === 'row_version_conflict'
            )
        ).toBe(true)
        expect(await h.run(h.service.getPolicy(claims))).toMatchObject({
            maxChildren: 3,
            runAsUid: 2000,
            runAsGid: 2000,
            taskCommandAllowlist: ['node', 'echo'],
            revision: 2,
        })

        for (const [input, reason, field] of [
            [
                { privileged: true },
                'hardening_policy_weakening_forbidden',
                'privileged',
            ],
            [
                { runAsUid: 0 },
                'hardening_policy_weakening_forbidden',
                'runAsUid',
            ],
            [
                { runAsGid: 0 },
                'hardening_policy_weakening_forbidden',
                'runAsGid',
            ],
            [
                { capabilitiesAdd: ['NET_RAW'] },
                'hardening_policy_weakening_forbidden',
                'capabilitiesAdd',
            ],
            [
                { readonlyRootfs: false },
                'hardening_policy_weakening_forbidden',
                'readonlyRootfs',
            ],
            [
                { noNewPrivileges: false },
                'hardening_policy_weakening_forbidden',
                'noNewPrivileges',
            ],
            [
                { seccompProfile: 'unconfined' },
                'hardening_policy_weakening_forbidden',
                'seccompProfile',
            ],
            [
                { capabilitiesDrop: ['NET_RAW'] },
                'capabilities_drop_required',
                'capabilitiesDrop',
            ],
        ] as const) {
            const refused = await h.runExit(
                h.service.updatePolicy(claims, input)
            )
            expect(refused.ok, reason).toBe(false)
            if (!refused.ok) {
                expect(refused.error).toBeInstanceOf(
                    RuntimeAppG03PreconditionError
                )
                const error = refused.error as RuntimeAppG03PreconditionError
                expect(error.statusCode).toBe(412)
                expect(error.reason).toBe(reason)
                expect(error.details).toMatchObject({
                    field,
                    dependency: 'process-policy',
                    manualPath:
                        'Operator → Runtime → workload process policy (hardening must stay non-root/non-privileged/read-only/no-new-privileges/seccomp RuntimeDefault/cap drop ALL)',
                })
            }
        }

        const invalid = await h.runExit(h.service.updatePolicy(claims, {}))
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(invalid.error).toBeInstanceOf(
                RuntimeAppG03InvalidArgumentError
            )
            expect(invalid.error.reason).toBe('invalid_policy_input')
        }

        const otherClaims = testClaims({ sub: 'wl_other' })
        const otherPolicy = await h.run(h.service.getPolicy(otherClaims))
        expect(otherPolicy).toMatchObject({
            maxChildren: 8,
            runAsUid: 1000,
            revision: 1,
        })
        await h.run(
            h.service.updatePolicy(otherClaims, {
                maxChildren: 2,
                killSwitch: true,
            })
        )
        expect(await h.run(h.service.getPolicy(claims))).toMatchObject({
            maxChildren: 3,
            runAsUid: 2000,
            killSwitch: false,
        })
    })

    it('leaves base and hardening state untouched when a memory policy update conflicts', async () => {
        const repo = makeMemoryProcessPolicyRepository({ now: () => NOW })
        const policyClaims = testClaims()
        const initial = await repo.getPolicy(policyClaims)
        const conflict = await repo.updatePolicy(
            policyClaims,
            { maxChildren: 1, runAsUid: 2000 },
            initial.revision + 1
        )
        expect(conflict.ok).toBe(false)
        if (!conflict.ok) {
            expect(conflict.kind).toBe('revision_conflict')
            expect(conflict.current).toEqual(initial)
        }
        expect(await repo.getPolicy(policyClaims)).toEqual(initial)

        const fresh = makeMemoryProcessPolicyRepository({ now: () => NOW })
        const freshConflict = await fresh.updatePolicy(
            policyClaims,
            { maxChildren: 1 },
            99
        )
        expect(freshConflict.ok).toBe(false)
        expect(fresh.state.policies.size).toBe(0)
    })

    it('CASes hardening first and skips the base write on conflict in the live repository', async () => {
        const liveClaims = testClaims()
        const baseRow = {
            organizationId: liveClaims.organizationId,
            projectId: liveClaims.projectId,
            environmentId: liveClaims.environmentId,
            serviceId: liveClaims.serviceId,
            deploymentId: liveClaims.deploymentId,
            workloadId: liveClaims.sub,
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
        }
        const hardeningRow = {
            organizationId: liveClaims.organizationId,
            projectId: liveClaims.projectId,
            environmentId: liveClaims.environmentId,
            serviceId: liveClaims.serviceId,
            deploymentId: liveClaims.deploymentId,
            workloadId: liveClaims.sub,
            runAsUid: 1000,
            runAsGid: 1000,
            privileged: false,
            capabilitiesDrop: ['ALL'],
            capabilitiesAdd: [],
            readonlyRootfs: true,
            noNewPrivileges: true,
            seccompProfile: 'RuntimeDefault',
        }
        const makeRepository = (state: {
            revision: number
            conflict: boolean
            log: string[]
            baseWrites: number
            base: Record<string, unknown>
        }) => {
            const select = (_fields?: unknown) => ({
                from: (table: unknown) => ({
                    where: () => ({
                        limit: async () =>
                            table === runtimeAppProcessHardeningPolicies
                                ? [
                                      {
                                          ...hardeningRow,
                                          revision: state.revision,
                                      },
                                  ]
                                : [state.base],
                    }),
                }),
            })
            const update = (table: unknown) => ({
                set: (values: Record<string, unknown>) => ({
                    where: () => ({
                        returning: async () => {
                            if (table !== runtimeAppProcessHardeningPolicies) {
                                return []
                            }
                            state.log.push('hardeningUpdate')
                            if (state.conflict) {
                                state.revision += 1
                                return []
                            }
                            state.revision = Number(values.revision)
                            return [{ ...hardeningRow, ...values }]
                        },
                    }),
                }),
            })
            const insert = (table: unknown) => ({
                values: (values: Record<string, unknown>) => ({
                    onConflictDoNothing: () => ({
                        returning: async () => {
                            state.log.push('hardeningInsert')
                            return []
                        },
                    }),
                    onConflictDoUpdate: async () => {
                        if (table === runtimeAppProcessPolicies) {
                            state.log.push('baseUpsert')
                            state.baseWrites += 1
                            state.base = { ...state.base, ...values }
                        }
                        return [values]
                    },
                }),
            })
            const tx = { select, update, insert }
            const db = {
                ...tx,
                transaction: async (
                    run: (inner: typeof tx) => Promise<unknown>
                ) => run(tx),
            }
            return new RuntimeAppProcessPolicyRepository.live({
                db,
            } as never)
        }

        const conflictState = {
            revision: 1,
            conflict: true,
            log: [] as string[],
            baseWrites: 0,
            base: { ...baseRow } as Record<string, unknown>,
        }
        const conflictRepo = makeRepository(conflictState)
        const conflict = await conflictRepo.updatePolicy(
            liveClaims,
            { maxChildren: 2, runAsUid: 2000 },
            1
        )
        expect(conflict).toMatchObject({
            ok: false,
            kind: 'revision_conflict',
            current: { revision: 2 },
        })
        expect(conflictState.baseWrites).toBe(0)
        expect(conflictState.base.maxChildren).toBe(8)
        expect(conflictState.log).toEqual(['hardeningUpdate'])

        const successState = {
            revision: 1,
            conflict: false,
            log: [] as string[],
            baseWrites: 0,
            base: { ...baseRow } as Record<string, unknown>,
        }
        const successRepo = makeRepository(successState)
        const success = await successRepo.updatePolicy(
            liveClaims,
            { maxChildren: 3, runAsUid: 2000 },
            1
        )
        expect(success).toMatchObject({
            ok: true,
            policy: { maxChildren: 3, runAsUid: 2000, revision: 2 },
        })
        expect(successState.baseWrites).toBe(1)
        expect(successState.base.maxChildren).toBe(3)
        expect(successState.log).toEqual(['hardeningUpdate', 'baseUpsert'])
    })

    it('returns typed store unavailable for policy routes when no policy repository is provided', async () => {
        const h = makeHarness({ withPolicyRepo: false })
        const get = await h.runExit(h.service.getPolicy(claims))
        expect(get.ok).toBe(false)
        if (!get.ok) {
            expect(get.error).toBeInstanceOf(RuntimeAppG03UnavailableError)
            expect(get.error.reason).toBe('runtime_store_unavailable')
        }
        const update = await h.runExit(
            h.service.updatePolicy(claims, { maxChildren: 2 })
        )
        expect(update.ok).toBe(false)
        if (!update.ok) {
            expect(update.error).toBeInstanceOf(RuntimeAppG03UnavailableError)
            expect(update.error.reason).toBe('runtime_store_unavailable')
        }
    })
})

describe('H02 hardening gates and engine verification', () => {
    it('applies the persisted policy to the spec and verifies against engine inspect', async () => {
        const h = makeHarness()
        await h.run(
            h.service.updatePolicy(claims, {
                runAsUid: 2000,
                runAsGid: 2000,
            })
        )
        const created = await createWorker(h)
        expect(created.status).toBe('running')
        const spec = h.engine.createInputs[0]?.spec as {
            User: string
            seccompProfile: string
            HostConfig: {
                Privileged: boolean
                ReadonlyRootfs: boolean
                CapDrop: string[]
                CapAdd: string[]
                SecurityOpt: string[]
            }
        }
        expect(spec.User).toBe('2000:2000')
        expect(spec.seccompProfile).toBe('RuntimeDefault')
        expect(spec.HostConfig).toMatchObject({
            Privileged: false,
            ReadonlyRootfs: true,
            CapDrop: ['ALL'],
            CapAdd: [],
            SecurityOpt: ['no-new-privileges=true'],
        })
        const row = h.repo.state.processes[0]!
        expect(row.spec).toMatchObject({
            User: '2000:2000',
            seccompProfile: 'RuntimeDefault',
        })
        expect(h.engine.calls).toContain('inspectProcess')
        const createAudit = h.repo.state.audits.find(
            (audit) => audit.action === 'processes.create'
        )
        expect(createAudit?.metadata).toMatchObject({
            actorId: claims.sub,
            origin: claims.act,
            nodeId: claims.node,
        })
    })

    it('refuses create when persisted policy is weakened', async () => {
        const h = makeHarness()
        seedPolicy(h, { privileged: true })
        const result = await h.runExit(
            h.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            const error = result.error as RuntimeAppG03PreconditionError
            expect(error.reason).toBe('privileged_forbidden')
            expect(error.details).toMatchObject({
                field: 'privileged',
                dependency: 'process-policy',
            })
        }
        expect(h.engine.createInputs).toHaveLength(0)
        expect(h.repo.state.processes).toHaveLength(0)
    })

    it('removes containers and fails rows when inspect shows hardening was not applied', async () => {
        const h = makeHarness()
        h.engine.mismatchOnCreate = true
        const result = await h.runExit(
            h.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            const error = result.error as RuntimeAppG03PreconditionError
            expect(error.statusCode).toBe(412)
            expect(error.reason).toBe('hardening_not_applied')
            expect(error.details).toMatchObject({
                dependency: 'process-engine',
                manualPath:
                    'Operator → Runtime → process engine (engine must honor hardening spec)',
            })
        }
        expect(h.engine.containers.size).toBe(0)
        expect(h.engine.calls).not.toContain('startProcess')
        expect(h.repo.state.processes[0]?.status).toBe('failed')
        expect(h.repo.state.processes[0]?.lastError).toBe(
            'hardening_not_applied'
        )
        expect(h.repo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.create',
                outcome: 'failed',
                reason: 'hardening_not_applied',
            })
        )
    })

    it('refuses create when engine inspect fails or is unavailable, never starting unverified containers', async () => {
        const inspectDown = makeHarness()
        inspectDown.engine.failInspect = true
        const inspected = await inspectDown.runExit(
            inspectDown.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(inspected.ok).toBe(false)
        if (!inspected.ok) {
            expect(inspected.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
            const error = inspected.error as RuntimeAppG03UnavailableError
            expect(error.statusCode).toBe(503)
            expect(error.reason).toBe('process_engine_unavailable')
            expect(error.details).toMatchObject({
                dependency: 'process-engine',
                manualPath:
                    'Operator → Runtime → process engine (configure Docker engine / DOCKER_HOST and retry)',
            })
        }
        expect(inspectDown.engine.containers.size).toBe(0)
        expect(inspectDown.engine.calls).not.toContain('startProcess')
        expect(inspectDown.repo.state.processes[0]?.status).toBe('failed')

        const down = makeHarness()
        down.engine.failCreate = true
        const created = await down.runExit(
            down.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(created.ok).toBe(false)
        if (!created.ok) {
            expect(created.error).toBeInstanceOf(RuntimeAppG03UnavailableError)
            expect(created.error.reason).toBe('engine_unavailable')
            expect(created.error.details).toMatchObject({
                dependency: 'process-engine',
                manualPath: expect.stringContaining('DOCKER_HOST'),
            })
        }
    })

    it('gates exec and task execution on the persisted hardening policy', async () => {
        const h = makeHarness()
        const created = await createWorker(h)
        const exec = await h.run(
            h.service.execProcess(claims, {
                processId: created.id,
                command: ['id'],
            })
        )
        expect(exec.exitCode).toBe(0)
        const task = await h.run(
            h.service.runTask(claims, { command: ['node', 'task.js'] })
        )
        expect(task.status).toBe('succeeded')

        seedPolicy(h, { privileged: true })
        for (const run of [
            () =>
                h.service.execProcess(claims, {
                    processId: created.id,
                    command: ['id'],
                }),
            () => h.service.runTask(claims, { command: ['node', 'task.js'] }),
        ]) {
            const refused = await h.runExit(
                run() as Effect.Effect<unknown, unknown, unknown>
            )
            expect(refused.ok).toBe(false)
            if (!refused.ok) {
                expect(refused.error).toBeInstanceOf(
                    RuntimeAppG03PreconditionError
                )
                expect(
                    (refused.error as RuntimeAppG03PreconditionError).reason
                ).toBe('privileged_forbidden')
            }
        }
    })

    it('refuses create when engine inspect reports unconfined or missing seccomp', async () => {
        for (const override of ['unconfined', 'missing'] as const) {
            const h = makeHarness()
            h.engine.seccompOnCreate = override
            const result = await h.runExit(
                h.service.createProcess(claims, {
                    name: 'worker',
                    image: G04_TEST_IMAGE,
                    command: ['node', 'worker.js'],
                })
            )
            expect(result.ok, override).toBe(false)
            if (!result.ok) {
                expect(result.error).toBeInstanceOf(
                    RuntimeAppG03PreconditionError
                )
                const error = result.error as RuntimeAppG03PreconditionError
                expect(error.statusCode).toBe(412)
                expect(error.reason).toBe('hardening_not_applied')
                expect(error.details).toMatchObject({
                    dependency: 'process-engine',
                    manualPath:
                        'Operator → Runtime → process engine (engine must honor hardening spec)',
                })
            }
            expect(h.engine.containers.size).toBe(0)
            expect(h.engine.calls).not.toContain('startProcess')
            expect(h.repo.state.processes[0]?.status).toBe('failed')
            expect(h.repo.state.processes[0]?.lastError).toBe(
                'hardening_not_applied'
            )
        }
    })
})

describe('H02 start, stop, restart, signal and health lifecycle', () => {
    it('starts, signals, restarts with rebuilt current policy and enforces isolation', async () => {
        const h = makeHarness()
        const created = await createWorker(h)
        const firstContainer = created.containerId!

        const stopped = await h.run(h.service.stopProcess(claims, created.id))
        expect(stopped.status).toBe('stopped')
        const stoppedHealth = await h.run(
            h.service.getProcess(claims, created.id)
        )
        expect(stoppedHealth.health).toEqual({
            status: 'unknown',
            source: 'none',
            checkedAt: NOW.toISOString(),
            reason: 'not_running',
        })

        await h.run(
            h.service.updatePolicy(claims, {
                runAsUid: 2000,
                runAsGid: 2000,
                maxCpuNano: 2_000_000_000,
            })
        )
        h.setNow(new Date(NOW.getTime() + 60_000))
        const started = await h.run(h.service.startProcess(claims, created.id))
        expect(started.status).toBe('running')
        expect(started.containerId).not.toBe(firstContainer)
        expect(started.restartCount).toBe(0)
        expect(started.expiresAt).toBe(
            new Date(NOW.getTime() + 60_000 + 3_600_000).toISOString()
        )
        const startSpec = h.engine.createInputs.at(-1)?.spec as {
            User: string
            HostConfig: { NanoCpus: number }
        }
        expect(startSpec.User).toBe('2000:2000')
        expect(startSpec.HostConfig.NanoCpus).toBe(2_000_000_000)
        expect(h.repo.state.processes[0]?.spec).toMatchObject({
            User: '2000:2000',
            seccompProfile: 'RuntimeDefault',
        })
        expect(
            h.repo.state.events.some(
                (event) =>
                    event.type === 'app.process.started' &&
                    event.eventId.includes(':started:')
            )
        ).toBe(true)
        const runningAgain = await h.run(
            h.service.startProcess(claims, created.id)
        )
        expect(runningAgain.containerId).toBe(started.containerId)
        const startAudit = h.repo.state.audits.find(
            (audit) =>
                audit.action === 'processes.start' &&
                audit.metadata?.alreadyRunning === true
        )
        expect(startAudit).toBeDefined()

        const hup = await h.run(
            h.service.signalProcess(claims, created.id, {
                signal: 'SIGHUP',
            })
        )
        expect(hup.status).toBe('running')
        expect(hup.containerId).toBe(started.containerId)

        const signaled = await h.run(
            h.service.signalProcess(claims, created.id, {
                signal: 'SIGTERM',
            })
        )
        expect(signaled.status).toBe('stopped')
        expect(signaled.containerId).toBeNull()
        expect(signaled.stoppedAt).toBe(
            new Date(NOW.getTime() + 60_000).toISOString()
        )
        expect(signaled.health).toEqual({
            status: 'unknown',
            source: 'none',
            checkedAt: new Date(NOW.getTime() + 60_000).toISOString(),
            reason: 'not_running',
        })
        expect(h.engine.signalInputs).toContainEqual({
            containerId: started.containerId,
            signal: 'SIGTERM',
        })
        expect(h.engine.containers.size).toBe(0)
        expect(
            h.repo.state.audits.some(
                (audit) =>
                    audit.action === 'processes.signal' &&
                    audit.metadata?.signal === 'SIGTERM' &&
                    audit.metadata?.status === 'stopped' &&
                    audit.metadata?.terminated === true
            )
        ).toBe(true)
        expect(
            h.repo.state.events.some(
                (event) => event.type === 'app.process.signaled'
            )
        ).toBe(true)

        await h.run(
            h.service.updatePolicy(claims, {
                runAsUid: 3000,
                runAsGid: 3000,
            })
        )
        const restarted = await h.run(
            h.service.restartProcess(claims, created.id)
        )
        expect(restarted.status).toBe('running')
        expect(restarted.restartCount).toBe(1)
        const restartSpec = h.engine.createInputs.at(-1)?.spec as {
            User: string
        }
        expect(restartSpec.User).toBe('3000:3000')
        expect(h.repo.state.processes[0]?.spec).toMatchObject({
            User: '3000:3000',
        })

        const other = testClaims({ sub: 'wl_other' })
        for (const run of [
            () => h.service.startProcess(other, created.id),
            () =>
                h.service.signalProcess(other, created.id, {
                    signal: 'SIGTERM',
                }),
            () => h.service.restartProcess(other, created.id),
        ]) {
            const refused = await h.runExit(
                run() as Effect.Effect<unknown, unknown, unknown>
            )
            expect(refused.ok).toBe(false)
            if (!refused.ok) {
                expect(refused.error).toBeInstanceOf(RuntimeAppG03NotFoundError)
                expect(
                    (refused.error as RuntimeAppG03NotFoundError).reason
                ).toBe('process_not_found')
            }
        }
    })

    it('maps signal unsupported/unavailable and start engine/verification failures typedly', async () => {
        const h = makeHarness()
        const created = await createWorker(h)

        h.engine.signalInvalid = true
        const unsupported = await h.runExit(
            h.service.signalProcess(claims, created.id, {
                signal: 'SIGHUP',
            })
        )
        expect(unsupported.ok).toBe(false)
        if (!unsupported.ok) {
            expect(unsupported.error).toBeInstanceOf(
                RuntimeAppG03PreconditionError
            )
            const error = unsupported.error as RuntimeAppG03PreconditionError
            expect(error.statusCode).toBe(412)
            expect(error.reason).toBe('signal_unsupported')
            expect(error.details).toMatchObject({
                signal: 'SIGHUP',
                dependency: 'docker-engine',
            })
            expect(String(error.details.manualPath)).toContain(
                'Operator → Runtime → process engine'
            )
        }
        h.engine.signalInvalid = false
        h.engine.failSignal = true
        const signalDown = await h.runExit(
            h.service.signalProcess(claims, created.id, {
                signal: 'SIGTERM',
            })
        )
        expect(signalDown.ok).toBe(false)
        if (!signalDown.ok) {
            expect(signalDown.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
            const error = signalDown.error as RuntimeAppG03UnavailableError
            expect(error.reason).toBe('process_engine_unavailable')
            expect(error.details).toMatchObject({
                dependency: 'process-engine',
                manualPath: expect.stringContaining('DOCKER_HOST'),
            })
        }
        h.engine.failSignal = false

        const invalidSignal = await h.runExit(
            h.service.signalProcess(claims, created.id, { signal: 'BOGUS' })
        )
        expect(invalidSignal.ok).toBe(false)
        if (!invalidSignal.ok) {
            expect(invalidSignal.error).toBeInstanceOf(
                RuntimeAppG03InvalidArgumentError
            )
            expect(invalidSignal.error.reason).toBe('invalid_signal')
        }

        await h.run(h.service.stopProcess(claims, created.id))
        const notRunning = await h.runExit(
            h.service.signalProcess(claims, created.id, {
                signal: 'SIGTERM',
            })
        )
        expect(notRunning.ok).toBe(false)
        if (!notRunning.ok) {
            expect(notRunning.error).toBeInstanceOf(
                RuntimeAppG03PreconditionError
            )
            expect(notRunning.error.reason).toBe('process_not_running')
        }

        h.engine.failStart = true
        const startDown = await h.runExit(
            h.service.startProcess(claims, created.id)
        )
        expect(startDown.ok).toBe(false)
        if (!startDown.ok) {
            expect(startDown.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
            const error = startDown.error as RuntimeAppG03UnavailableError
            expect(error.reason).toBe('process_engine_unavailable')
            expect(error.details).toMatchObject({
                dependency: 'process-engine',
                manualPath: expect.stringContaining('DOCKER_HOST'),
            })
        }
        expect(h.engine.containers.size).toBe(0)
        h.engine.failStart = false

        h.engine.mismatchOnCreate = true
        const startMismatch = await h.runExit(
            h.service.startProcess(claims, created.id)
        )
        expect(startMismatch.ok).toBe(false)
        if (!startMismatch.ok) {
            expect(startMismatch.error).toBeInstanceOf(
                RuntimeAppG03PreconditionError
            )
            expect(startMismatch.error.reason).toBe('hardening_not_applied')
        }
        expect(h.engine.containers.size).toBe(0)
        h.engine.mismatchOnCreate = false

        h.engine.failInspect = true
        const startInspect = await h.runExit(
            h.service.startProcess(claims, created.id)
        )
        expect(startInspect.ok).toBe(false)
        if (!startInspect.ok) {
            expect(startInspect.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
            expect(startInspect.error.reason).toBe('process_engine_unavailable')
        }
        expect(h.engine.containers.size).toBe(0)
    })

    it('reports live health honestly and tolerates probe failures on reads', async () => {
        const h = makeHarness()
        const created = await createWorker(h)
        const listed = await h.run(h.service.listProcesses(claims))
        expect(listed.processes[0]?.health).toMatchObject({
            status: 'unknown',
            source: 'engine',
            checkedAt: NOW.toISOString(),
            reason: 'health_status_unknown',
        })

        h.engine.containers.get(created.containerId!)!.health = 'healthy'
        expect(
            (await h.run(h.service.getProcess(claims, created.id))).health
        ).toMatchObject({
            status: 'healthy',
            source: 'engine',
            reason: null,
        })
        h.engine.containers.get(created.containerId!)!.health = 'unhealthy'
        expect(
            (await h.run(h.service.getProcess(claims, created.id))).health
        ).toMatchObject({
            status: 'unhealthy',
            source: 'engine',
            reason: null,
        })
        h.engine.containers.get(created.containerId!)!.health = null
        expect(
            (await h.run(h.service.getProcess(claims, created.id))).health
        ).toMatchObject({
            status: 'unknown',
            source: 'engine',
            reason: 'health_status_unknown',
        })

        h.engine.failInspect = true
        const probeFailed = await h.run(
            h.service.getProcess(claims, created.id)
        )
        expect(probeFailed.health).toEqual({
            status: 'unknown',
            source: 'none',
            checkedAt: NOW.toISOString(),
            reason: 'probe_unavailable:process_engine_unavailable',
        })
    })

    it('records SIGKILL as stopped and clears the container id', async () => {
        const h = makeHarness()
        const created = await createWorker(h)
        const killed = await h.run(
            h.service.signalProcess(claims, created.id, {
                signal: 'SIGKILL',
            })
        )
        expect(killed.status).toBe('stopped')
        expect(killed.containerId).toBeNull()
        expect(killed.stoppedAt).toBe(NOW.toISOString())
        expect(h.engine.containers.size).toBe(0)
        const stored = await h.run(h.service.getProcess(claims, created.id))
        expect(stored.status).toBe('stopped')
        expect(stored.containerId).toBeNull()
        expect(stored.health).toMatchObject({
            source: 'none',
            reason: 'not_running',
        })
    })

    it('recreates dead or missing containers on the start fast path', async () => {
        const h = makeHarness()
        const created = await createWorker(h)
        const firstId = created.containerId!
        h.engine.containers.get(firstId)!.status = 'exited'
        const restarted = await h.run(
            h.service.startProcess(claims, created.id)
        )
        expect(restarted.status).toBe('running')
        expect(restarted.containerId).not.toBe(firstId)
        expect(restarted.restartCount).toBe(0)
        expect(h.engine.containers.has(firstId)).toBe(false)
        expect(h.repo.state.processes[0]?.containerId).toBe(
            restarted.containerId
        )

        const secondId = restarted.containerId!
        h.engine.containers.delete(secondId)
        const recreated = await h.run(
            h.service.startProcess(claims, created.id)
        )
        expect(recreated.status).toBe('running')
        expect(recreated.containerId).not.toBe(secondId)
        expect(h.repo.state.processes[0]?.containerId).toBe(
            recreated.containerId
        )
    })

    it('marks restart failures failed with null containerId and failed audit', async () => {
        const createFail = makeHarness()
        const first = await createWorker(createFail)
        createFail.engine.failCreate = true
        const failedCreate = await createFail.runExit(
            createFail.service.restartProcess(claims, first.id)
        )
        expect(failedCreate.ok).toBe(false)
        if (!failedCreate.ok) {
            expect(failedCreate.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
        }
        expect(createFail.engine.containers.size).toBe(0)
        expect(createFail.repo.state.processes[0]).toMatchObject({
            status: 'failed',
            containerId: null,
        })
        expect(createFail.repo.state.processes[0]?.lastError).toBe(
            'engine_unavailable'
        )
        expect(createFail.repo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.restart',
                outcome: 'failed',
                reason: 'engine_unavailable',
            })
        )

        const startFail = makeHarness()
        const second = await createWorker(startFail)
        startFail.engine.failStart = true
        const failedStart = await startFail.runExit(
            startFail.service.restartProcess(claims, second.id)
        )
        expect(failedStart.ok).toBe(false)
        if (!failedStart.ok) {
            expect(failedStart.error).toBeInstanceOf(
                RuntimeAppG03UnavailableError
            )
        }
        expect(startFail.engine.containers.size).toBe(0)
        expect(startFail.repo.state.processes[0]).toMatchObject({
            status: 'failed',
            containerId: null,
        })
        expect(startFail.repo.state.processes[0]?.lastError).toBe(
            'engine_unavailable'
        )
        expect(startFail.repo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.restart',
                outcome: 'failed',
                reason: 'engine_unavailable',
            })
        )
    })

    it('enforces maxChildren on start and restart while allowing within quota', async () => {
        const h = makeHarness()
        seedPolicy(h, { maxChildren: 1 })
        const first = await createWorker(h, { name: 'a' })
        await h.run(h.service.stopProcess(claims, first.id))
        const second = await createWorker(h, { name: 'b' })
        const secondContainerId = second.containerId!

        const startRefused = await h.runExit(
            h.service.startProcess(claims, first.id)
        )
        expect(startRefused.ok).toBe(false)
        if (!startRefused.ok) {
            expect(startRefused.error).toBeInstanceOf(
                RuntimeAppG03QuotaExceededError
            )
            const error = startRefused.error as RuntimeAppG03QuotaExceededError
            expect(error.statusCode).toBe(429)
            expect(error.reason).toBe('quota_exceeded')
        }

        const restartRefused = await h.runExit(
            h.service.restartProcess(claims, first.id)
        )
        expect(restartRefused.ok).toBe(false)
        if (!restartRefused.ok) {
            expect(restartRefused.error).toBeInstanceOf(
                RuntimeAppG03QuotaExceededError
            )
            expect(
                (restartRefused.error as RuntimeAppG03QuotaExceededError).reason
            ).toBe('quota_exceeded')
        }
        expect(h.engine.containers.has(secondContainerId)).toBe(true)

        const secondRestarted = await h.run(
            h.service.restartProcess(claims, second.id)
        )
        expect(secondRestarted.status).toBe('running')

        await h.run(h.service.stopProcess(claims, second.id))
        const firstStarted = await h.run(
            h.service.startProcess(claims, first.id)
        )
        expect(firstStarted.status).toBe('running')
    })
})
