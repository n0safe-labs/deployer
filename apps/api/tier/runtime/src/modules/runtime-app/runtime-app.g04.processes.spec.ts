import { Context, Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03ForbiddenError,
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
    ownershipLabelsFor,
    processIdentityFromClaims,
    type RuntimeAppG04ConfigShape,
} from './runtime-app.g04.rules'
import {
    G04_TEST_IMAGE,
    G04_TEST_IMAGE_DIGEST,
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
    RUNTIME_APP_PROCESS_APPROVAL_DEPENDENCY,
    RUNTIME_APP_PROCESS_CREATE_ACTION,
    RUNTIME_APP_PROCESS_CREATE_PERMISSION,
    RUNTIME_APP_PROCESS_EXEC_ACTION,
    RUNTIME_APP_PROCESS_EXEC_PERMISSION,
    RuntimeAppProcessApprovalPort,
    processCreateResourceHash,
    processExecResourceHash,
    type RuntimeAppProcessApprovalPortShape,
    type RuntimeAppProcessApprovalResult,
} from './runtime-app.process-approval.port'
import {
    RuntimeAppCosignEnforcePort,
    type RuntimeAppCosignEnforcePortShape,
} from './runtime-app.process-cosign.port'
import {
    RuntimeAppEgressDefaultDenyPort,
    type RuntimeAppEgressDefaultDenyPortShape,
} from './runtime-app.process-egress.port'
import { RuntimeAppPortLeasesService } from './runtime-app.port-leases.service'
import {
    RuntimeAppProcessesService,
    type ProcessLogStreamItem,
} from './runtime-app.processes.service'

const NOW = new Date('2026-01-05T00:00:00.000Z')
const claims = testClaims()

type Harness = {
    repo: MemoryG04Repository
    engine: FakeEngine
    config: RuntimeAppG04ConfigShape
    now: () => Date
    setNow: (date: Date) => void
    service: InstanceType<typeof RuntimeAppProcessesService.live>
    portLeases: InstanceType<typeof RuntimeAppPortLeasesService.live>
    run: <A, E>(effect: Effect.Effect<A, E, unknown>) => Promise<A>
    runExit: <A, E>(
        effect: Effect.Effect<A, E, unknown>
    ) => Promise<
        | { readonly ok: true; readonly value: A }
        | { readonly ok: false; readonly error: E }
    >
}

type PortOverrides = {
    readonly cosign?: RuntimeAppCosignEnforcePortShape
    readonly egress?: RuntimeAppEgressDefaultDenyPortShape
    readonly approval?: RuntimeAppProcessApprovalPortShape
}

function makeHarness(
    configOverrides: Partial<RuntimeAppG04ConfigShape> = {},
    portOverrides: PortOverrides = {}
): Harness {
    const repo = makeMemoryG04Repository()
    const engine = makeFakeEngine()
    let now = NOW
    const config: RuntimeAppG04ConfigShape = {
        ...DEFAULT_G04_CONFIG,
        cosignEnforceAvailable: true,
        egressDefaultDenyAvailable: true,
        now: () => now,
        ...configOverrides,
    }
    const cosign = portOverrides.cosign ?? makeFakeCosignEnforcePort().shape
    const egress = portOverrides.egress ?? makeFakeEgressDefaultDenyPort().shape
    const approval =
        portOverrides.approval ?? makeFakeProcessApprovalPort().shape
    const context = Context.empty().pipe(
        Context.add(RuntimeAppG04Repository, repo),
        Context.add(ProcessEnginePort, engine),
        Context.add(RuntimeAppG04Config, config),
        Context.add(RuntimeAppCosignEnforcePort, cosign),
        Context.add(RuntimeAppEgressDefaultDenyPort, egress),
        Context.add(RuntimeAppProcessApprovalPort, approval)
    )
    const service = new RuntimeAppProcessesService.live({ now: () => now })
    const portLeases = new RuntimeAppPortLeasesService.live({
        now: () => now,
    })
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
        config,
        now: () => now,
        setNow: (date) => {
            now = date
        },
        service,
        portLeases,
        run,
        runExit,
    }
}

async function createProcess(
    h: Harness,
    overrides: Record<string, unknown> = {}
): Promise<{ id: string; name: string }> {
    const created = await h.run(
        h.service.createProcess(claims, {
            name: 'worker',
            image: G04_TEST_IMAGE,
            command: ['node', 'worker.js'],
            ...overrides,
        })
    )
    return { id: created.id, name: created.name }
}

describe('G04 processes service', () => {
    it('creates, lists, gets, stops and restarts with hardened spec and audit', async () => {
        const h = makeHarness()
        const created = await createProcess(h)
        expect(created.id).toBeTruthy()
        const proc = await h.run(h.service.getProcess(claims, created.id))
        expect(proc.status).toBe('running')
        expect(proc.containerId).toBe('container_1')
        expect(proc.image).toBe('registry.example/app')
        expect(proc.imageDigest).toBe(G04_TEST_IMAGE_DIGEST)
        expect(proc.ownershipLabels).toEqual(
            ownershipLabelsFor(processIdentityFromClaims(claims))
        )
        expect(h.engine.createInputs[0]?.spec).toMatchObject({
            User: '1000:1000',
            HostConfig: {
                CapDrop: ['ALL'],
                SecurityOpt: ['no-new-privileges=true'],
                ReadonlyRootfs: true,
                PublishAllPorts: false,
                PortBindings: {},
            },
        })

        const listed = await h.run(h.service.listProcesses(claims))
        expect(listed.processes).toHaveLength(1)
        expect(listed.quota).toMatchObject({
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
        })

        const stopped = await h.run(h.service.stopProcess(claims, created.id))
        expect(stopped.status).toBe('stopped')
        expect(stopped.stoppedAt).not.toBeNull()

        const restarted = await h.run(
            h.service.restartProcess(claims, created.id)
        )
        expect(restarted.status).toBe('running')
        expect(restarted.restartCount).toBe(1)
        expect(restarted.stoppedAt).toBeNull()

        const actions = h.repo.state.audits.map((audit) => audit.action)
        expect(actions).toContain('processes.create')
        expect(actions).toContain('processes.get')
        expect(actions).toContain('processes.list')
        expect(actions).toContain('processes.stop')
        expect(actions).toContain('processes.restart')
        expect(JSON.stringify(h.repo.state.audits)).not.toContain(
            'ghp_0123456789'
        )
        const eventTypes = h.repo.state.events.map((event) => event.type)
        expect(eventTypes).toContain('app.process.started')
        expect(eventTypes).toContain('app.process.stopped')
        expect(eventTypes).toContain('app.process.restarted')
    })

    it('strictly rejects spoofed labels/ports/mounts/network', async () => {
        const h = makeHarness()
        for (const extra of [
            { labels: { 'deployer.child': 'true' } },
            { ports: [8080] },
            { mounts: ['/var/run/docker.sock:/var/run/docker.sock'] },
            { network: 'host' },
            { privileged: true },
        ]) {
            const result = await h.runExit(
                h.service.createProcess(claims, {
                    name: 'worker',
                    image: G04_TEST_IMAGE,
                    command: ['node', 'worker.js'],
                    ...extra,
                })
            )
            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.error).toBeInstanceOf(
                    RuntimeAppG03InvalidArgumentError
                )
            }
        }
        expect(h.repo.state.processes).toHaveLength(0)
        expect(h.engine.containers.size).toBe(0)
    })

    it('enforces tenant/workload isolation on every process route', async () => {
        const h = makeHarness()
        const created = await createProcess(h)
        const otherClaims = testClaims({ sub: 'wl_other' })
        for (const action of [
            () => h.service.getProcess(otherClaims, created.id),
            () => h.service.stopProcess(otherClaims, created.id),
            () => h.service.restartProcess(otherClaims, created.id),
            () =>
                h.service.execProcess(otherClaims, {
                    processId: created.id,
                    command: ['id'],
                }),
            () =>
                h.service.logsStream(otherClaims, created.id, {
                    tail: 10,
                    limit: 10,
                }),
        ]) {
            const result = await h.runExit(
                action() as Effect.Effect<unknown, unknown, unknown>
            )
            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.error).toBeInstanceOf(RuntimeAppG03NotFoundError)
                expect(
                    (result.error as RuntimeAppG03NotFoundError).reason
                ).toBe('process_not_found')
            }
        }
    })

    it('enforces quota, rate limit and kill switch', async () => {
        const quotaHarness = makeHarness()
        const policyKey = `${claims.organizationId}:${claims.serviceId}:${claims.deploymentId}:${claims.sub}`
        quotaHarness.repo.state.policies.set(policyKey, {
            maxChildren: 1,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
        })
        await createProcess(quotaHarness)
        const quota = await quotaHarness.runExit(
            quotaHarness.service.createProcess(claims, {
                name: 'worker2',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(quota.ok).toBe(false)
        if (!quota.ok) {
            expect(quota.error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
            expect(
                (quota.error as RuntimeAppG03QuotaExceededError).reason
            ).toBe('quota_exceeded')
        }

        const rateHarness = makeHarness()
        rateHarness.repo.state.policies.set(policyKey, {
            maxChildren: 8,
            createRateLimitPerMinute: 1,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
        })
        await createProcess(rateHarness)
        const rate = await rateHarness.runExit(
            rateHarness.service.createProcess(claims, {
                name: 'worker2',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(rate.ok).toBe(false)
        if (!rate.ok) {
            expect(rate.error).toBeInstanceOf(RuntimeAppG03QuotaExceededError)
            expect((rate.error as RuntimeAppG03QuotaExceededError).reason).toBe(
                'rate_limit_exceeded'
            )
        }

        const killHarness = makeHarness()
        killHarness.repo.state.policies.set(policyKey, {
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: true,
            execEnabled: true,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
        })
        const kill = await killHarness.runExit(
            killHarness.service.createProcess(claims, {
                name: 'worker2',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(kill.ok).toBe(false)
        if (!kill.ok) {
            expect(kill.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect((kill.error as RuntimeAppG03PreconditionError).reason).toBe(
                'kill_switch_enabled'
            )
        }
    })

    it('typed-refuses missing hardening dependencies and engine outages', async () => {
        const noCosign = makeHarness(
            { cosignEnforceAvailable: true },
            {
                cosign: makeFakeCosignEnforcePort({
                    available: false,
                    reason: 'cosign is not installed on this node',
                }).shape,
            }
        )
        const cosign = await noCosign.runExit(
            noCosign.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(cosign.ok).toBe(false)
        if (!cosign.ok) {
            expect(cosign.error).toBeInstanceOf(RuntimeAppG03PreconditionError)
            expect(
                (cosign.error as RuntimeAppG03PreconditionError).reason
            ).toBe('cosign_enforce_unavailable')
            expect(
                (cosign.error as RuntimeAppG03PreconditionError).details
            ).toMatchObject({
                dependency: 'cosign-enforce',
                manualPath: expect.stringContaining('Operator → Images'),
            })
        }
        expect(noCosign.repo.state.processes).toHaveLength(0)
        expect(noCosign.engine.containers.size).toBe(0)

        const noEgress = makeHarness(
            { egressDefaultDenyAvailable: true },
            {
                egress: makeFakeEgressDefaultDenyPort({
                    enforced: false,
                    reason: 'node agent egress status reported pending',
                    chain: 'DEPLOYER-EG-00000000',
                }).shape,
            }
        )
        const egress = await noEgress.runExit(
            noEgress.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(egress.ok).toBe(false)
        if (!egress.ok) {
            expect(
                (egress.error as RuntimeAppG03PreconditionError).reason
            ).toBe('egress_default_deny_unavailable')
            expect(
                (egress.error as RuntimeAppG03PreconditionError).details
            ).toMatchObject({
                dependency: 'egress-default-deny',
                manualPath: expect.stringContaining('NODE_AGENT_SOCKET'),
            })
        }
        expect(noEgress.repo.state.processes).toHaveLength(0)
        expect(noEgress.engine.containers.size).toBe(0)

        const noPolicy = makeHarness({ imagePolicyAvailable: false })
        const policy = await noPolicy.runExit(
            noPolicy.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(policy.ok).toBe(false)
        if (!policy.ok) {
            expect(
                (policy.error as RuntimeAppG03PreconditionError).reason
            ).toBe('image_policy_unavailable')
        }

        const engineDown = makeHarness()
        engineDown.engine.failCreate = true
        const down = await engineDown.runExit(
            engineDown.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(down.ok).toBe(false)
        if (!down.ok) {
            expect(down.error).toBeInstanceOf(RuntimeAppG03UnavailableError)
            expect((down.error as RuntimeAppG03UnavailableError).reason).toBe(
                'engine_unavailable'
            )
        }
        expect(engineDown.repo.state.processes[0]?.status).toBe('failed')
    })

    it('maps foreign ownership labels to 403 without adopting or killing', async () => {
        const h = makeHarness()
        h.engine.ownershipMismatchOnCreate = true
        const result = await h.runExit(
            h.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(result.ok).toBe(false)
        if (!result.ok) {
            expect(result.error).toBeInstanceOf(RuntimeAppG03ForbiddenError)
            expect((result.error as RuntimeAppG03ForbiddenError).reason).toBe(
                'ownership_mismatch'
            )
        }
    })

    it('expires processes by TTL and reaps only owned child orphans', async () => {
        const h = makeHarness()
        const first = await createProcess(h, { name: 'worker', ttlSeconds: 60 })
        h.setNow(new Date(NOW.getTime() + 61_000))
        const expired = await h.run(h.service.getProcess(claims, first.id))
        expect(expired.status).toBe('stopped')
        expect(expired.lastError).toBe('ttl_expired')
        expect(expired.containerId).toBeNull()
        expect(expired.health).toMatchObject({
            status: 'unknown',
            source: 'none',
            reason: 'not_running',
        })
        expect(h.engine.containers.size).toBe(0)

        h.setNow(NOW)
        const active = await createProcess(h, {
            name: 'worker2',
            ttlSeconds: 3600,
        })
        const activeRow = h.repo.state.processes.find(
            (row) => row.id === active.id
        )!
        const labels = ownershipLabelsFor(processIdentityFromClaims(claims))
        h.engine.containers.set('orphan-1', {
            id: 'orphan-1',
            name: 'orphan',
            labels,
            status: 'running',
        })
        h.engine.containers.set('foreign-1', {
            id: 'foreign-1',
            name: 'foreign',
            labels: { 'deployer.child': 'false' },
            status: 'running',
        })
        const gc = await h.run(
            h.service.reconcileOrphans(new Date(NOW.getTime() + 2 * 3600_000))
        )
        expect(gc.removed).toContain('orphan-1')
        expect(gc.removed).not.toContain('foreign-1')
        expect(h.engine.containers.has('foreign-1')).toBe(true)
        expect(h.engine.containers.has(activeRow.containerId!)).toBe(false)
    })

    it('execs with policy gates, output bounds, redaction and digest-only audit', async () => {
        const h = makeHarness()
        const created = await createProcess(h)
        h.engine.execResult = {
            exitCode: 0,
            output: `token ghp_0123456789abcdefghijklmnopqrstuvwxyz ${'x'.repeat(500)}`,
            truncated: false,
            timedOut: false,
            durationMs: 9,
        }
        const exec = await h.run(
            h.service.execProcess(claims, {
                processId: created.id,
                command: ['sh', '-c', 'echo secret=supersecret'],
                timeoutMs: 500,
                maxOutputBytes: 256,
            })
        )
        expect(exec.exitCode).toBe(0)
        expect(exec.output).toContain('[REDACTED')
        expect(exec.output).not.toContain('ghp_0123456789')
        expect(exec.outputTruncated).toBe(true)
        expect(exec.commandDigest).toMatch(/^[0-9a-f]{64}$/)
        const execAudit = h.repo.state.audits.find(
            (audit) => audit.action === 'processes.exec'
        )
        expect(execAudit?.metadata).toMatchObject({
            commandDigest: exec.commandDigest,
            exitCode: 0,
        })
        expect(JSON.stringify(execAudit)).not.toContain('supersecret')
        expect(h.repo.state.events.map((e) => e.type)).toContain(
            'app.process.executed'
        )

        const key = `${claims.organizationId}:${claims.serviceId}:${claims.deploymentId}:${claims.sub}`
        h.repo.state.policies.set(key, {
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: false,
            execRequiresApproval: false,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
        })
        const disabled = await h.runExit(
            h.service.execProcess(claims, {
                processId: created.id,
                command: ['id'],
            })
        )
        expect(disabled.ok).toBe(false)
        if (!disabled.ok) {
            expect(
                (disabled.error as RuntimeAppG03PreconditionError).reason
            ).toBe('exec_disabled')
        }

        const approvalHarness = makeHarness()
        const approvedProcess = await createProcess(approvalHarness, {
            name: 'worker-approval',
        })
        approvalHarness.repo.state.policies.set(key, {
            maxChildren: 8,
            createRateLimitPerMinute: 10,
            killSwitch: false,
            execEnabled: true,
            execRequiresApproval: true,
            taskCommandAllowlist: null,
            maxCpuNano: 1_000_000_000,
            maxMemoryBytes: 536_870_912,
        })
        const approved = await approvalHarness.run(
            approvalHarness.service.execProcess(claims, {
                processId: approvedProcess.id,
                command: ['id'],
            })
        )
        expect(approved.exitCode).toBe(0)

        const approvalRequired: RuntimeAppProcessApprovalResult = {
            allowed: false,
            reason: 'approval_required',
            message:
                'approval_required: ask another admin to approve this action',
        }
        const deniedApproval = makeFakeProcessApprovalPort((input) =>
            input.actionType === RUNTIME_APP_PROCESS_CREATE_ACTION
                ? { allowed: true }
                : approvalRequired
        )
        const deniedHarness = makeHarness(
            {},
            { approval: deniedApproval.shape }
        )
        const deniedProcess = await createProcess(deniedHarness, {
            name: 'worker-denied',
        })
        const execBefore = deniedHarness.engine.calls.filter(
            (call) => call === 'execProcess'
        ).length
        const approval = await deniedHarness.runExit(
            deniedHarness.service.execProcess(claims, {
                processId: deniedProcess.id,
                command: ['id'],
            })
        )
        expect(approval.ok).toBe(false)
        if (!approval.ok) {
            const error = approval.error as RuntimeAppG03PreconditionError
            expect(error.reason).toBe('approval_required')
            expect(error.details).toMatchObject({
                dependency: RUNTIME_APP_PROCESS_APPROVAL_DEPENDENCY,
                actionType: RUNTIME_APP_PROCESS_EXEC_ACTION,
                actionId: deniedProcess.id,
                resourceHash: processExecResourceHash({
                    claims,
                    processId: deniedProcess.id,
                    command: ['id'],
                    timeoutMs: 10_000,
                    maxOutputBytes: 65_536,
                }),
            })
        }
        expect(
            deniedHarness.engine.calls.filter((call) => call === 'execProcess')
                .length
        ).toBe(execBefore)
        expect(deniedHarness.repo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.exec',
                outcome: 'denied',
                reason: 'approval_required',
            })
        )
        const execApprovalCall = deniedApproval.calls.find(
            (call) => call.actionType === RUNTIME_APP_PROCESS_EXEC_ACTION
        )
        expect(execApprovalCall).toMatchObject({
            requesterId: claims.sub,
            actionType: RUNTIME_APP_PROCESS_EXEC_ACTION,
            actionId: deniedProcess.id,
            permission: RUNTIME_APP_PROCESS_EXEC_PERMISSION,
            resourceHash: processExecResourceHash({
                claims,
                processId: deniedProcess.id,
                command: ['id'],
                timeoutMs: 10_000,
                maxOutputBytes: 65_536,
            }),
        })
    })

    it('requires action-bound approval for create with exact binding and refuses without side effects', async () => {
        const approval = makeFakeProcessApprovalPort((input) => {
            if (input.actionType === RUNTIME_APP_PROCESS_CREATE_ACTION) {
                return {
                    allowed: false,
                    reason: 'approval_required',
                    message:
                        'approval_required: ask another admin to approve this action',
                }
            }
            return { allowed: true }
        })
        const h = makeHarness({}, { approval: approval.shape })
        const result = await h.runExit(
            h.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(result.ok).toBe(false)
        const expectedHash = processCreateResourceHash({
            claims,
            name: 'worker',
            image: G04_TEST_IMAGE,
            command: ['node', 'worker.js'],
            ttlSeconds: 3600,
        })
        if (!result.ok) {
            const error = result.error as RuntimeAppG03PreconditionError
            expect(error.reason).toBe('approval_required')
            expect(error.details).toMatchObject({
                dependency: RUNTIME_APP_PROCESS_APPROVAL_DEPENDENCY,
                actionType: RUNTIME_APP_PROCESS_CREATE_ACTION,
                actionId: 'worker',
                resourceHash: expectedHash,
            })
        }
        expect(approval.calls).toEqual([
            {
                requesterId: claims.sub,
                actionType: RUNTIME_APP_PROCESS_CREATE_ACTION,
                actionId: 'worker',
                resourceHash: expectedHash,
                permission: RUNTIME_APP_PROCESS_CREATE_PERMISSION,
            },
        ])
        expect(h.repo.state.processes).toHaveLength(0)
        expect(h.engine.createInputs).toHaveLength(0)
        expect(h.repo.state.audits).toContainEqual(
            expect.objectContaining({
                action: 'processes.create',
                outcome: 'denied',
                reason: 'approval_required',
            })
        )

        const allowedApproval = makeFakeProcessApprovalPort()
        const allowedHarness = makeHarness(
            {},
            { approval: allowedApproval.shape }
        )
        const created = await createProcess(allowedHarness)
        expect(created.name).toBe('worker')
        expect(allowedApproval.calls[0]).toMatchObject({
            requesterId: claims.sub,
            actionType: RUNTIME_APP_PROCESS_CREATE_ACTION,
            actionId: 'worker',
            permission: RUNTIME_APP_PROCESS_CREATE_PERMISSION,
            resourceHash: processCreateResourceHash({
                claims,
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
                ttlSeconds: 3600,
            }),
        })
    })

    it('gates on real capability ports instead of env booleans', async () => {
        const cosign = makeFakeCosignEnforcePort()
        const egress = makeFakeEgressDefaultDenyPort()
        const h = makeHarness(
            {
                cosignEnforceAvailable: false,
                egressDefaultDenyAvailable: false,
            },
            { cosign: cosign.shape, egress: egress.shape }
        )
        const created = await createProcess(h)
        expect(created.id).toBeTruthy()
        expect(cosign.probeCalls()).toBeGreaterThan(0)
        expect(egress.calls.length).toBeGreaterThan(0)
        expect(egress.calls[0]).toMatchObject({ sub: claims.sub })

        const unavailable = makeHarness(
            {
                cosignEnforceAvailable: true,
                egressDefaultDenyAvailable: true,
            },
            {
                cosign: makeFakeCosignEnforcePort({
                    available: false,
                    reason: 'cosign is not installed on this node',
                }).shape,
            }
        )
        const refused = await unavailable.runExit(
            unavailable.service.createProcess(claims, {
                name: 'worker',
                image: G04_TEST_IMAGE,
                command: ['node', 'worker.js'],
            })
        )
        expect(refused.ok).toBe(false)
        if (!refused.ok) {
            expect(
                (refused.error as RuntimeAppG03PreconditionError).reason
            ).toBe('cosign_enforce_unavailable')
        }
        expect(unavailable.repo.state.processes).toHaveLength(0)
        expect(unavailable.engine.createInputs).toHaveLength(0)
    })

    it('streams redacted logs with cursor resume and cancellation cleanup', async () => {
        const h = makeHarness()
        const created = await createProcess(h)
        h.engine.logs = [
            {
                at: '2026-01-05T00:00:01.000Z',
                stream: 'stdout',
                text: 'started ok',
            },
            {
                at: '2026-01-05T00:00:02.000Z',
                stream: 'stderr',
                text: 'error with token ghp_0123456789abcdefghijklmnopqrstuvwxyz',
            },
            {
                at: '2026-01-05T00:00:03.000Z',
                stream: 'stdout',
                text: 'done',
            },
        ]
        const first = await h.run(
            h.service.logsStream(claims, created.id, { tail: 10, limit: 10 })
        )
        const lines: ProcessLogStreamItem[] = []
        for (;;) {
            const step = await first.next()
            if (step.done === true) break
            lines.push(step.value)
        }
        expect(lines).toHaveLength(3)
        expect(lines[1]?.line.message).toContain('[REDACTED')
        expect(lines[1]?.line.message).not.toContain('ghp_0123456789')
        expect(lines[1]?.line.level).toBe('error')

        const resumed = await h.run(
            h.service.logsStream(claims, created.id, {
                after: lines[0]!.cursor,
                tail: 10,
                limit: 10,
            })
        )
        const resumedLines: ProcessLogStreamItem[] = []
        for (;;) {
            const step = await resumed.next()
            if (step.done === true) break
            resumedLines.push(step.value)
        }
        expect(resumedLines.map((entry) => entry.line.message)).toEqual([
            lines[1]!.line.message,
            lines[2]!.line.message,
        ])

        const invalid = await h.runExit(
            h.service.logsStream(claims, created.id, {
                after: 'bad-cursor',
                tail: 10,
                limit: 10,
            })
        )
        expect(invalid.ok).toBe(false)
        if (!invalid.ok) {
            expect(
                (invalid.error as RuntimeAppG03InvalidArgumentError).reason
            ).toBe('invalid_cursor')
        }

        const cancellable = await h.run(
            h.service.logsStream(claims, created.id, { tail: 10, limit: 10 })
        )
        await cancellable.next()
        await cancellable.return?.()
    })

    it('runs one-off tasks with allowlist, image, caps, TTL and audit', async () => {
        const h = makeHarness()
        h.engine.taskResult = {
            containerId: 'task-c1',
            exitCode: 0,
            output: `task ghp_0123456789abcdefghijklmnopqrstuvwxyz`,
            truncated: false,
            timedOut: false,
            durationMs: 4,
        }
        const task = await h.run(
            h.service.runTask(claims, {
                command: ['bun', 'run', 'task.ts'],
                timeoutMs: 1000,
                ttlSeconds: 60,
                maxOutputBytes: 1024,
            })
        )
        expect(task.status).toBe('succeeded')
        expect(task.image).toBe('registry.example/app')
        expect(task.imageDigest).toBe(G04_TEST_IMAGE_DIGEST)
        expect(task.output).toContain('[REDACTED')
        expect(task.output).not.toContain('ghp_0123456789')
        expect(task.commandDigest).toMatch(/^[0-9a-f]{64}$/)
        const taskAudit = h.repo.state.audits.find(
            (audit) => audit.action === 'processes.task.run'
        )
        expect(JSON.stringify(taskAudit)).not.toContain('ghp_0123456789')
        expect(taskAudit?.metadata).toMatchObject({
            commandDigest: task.commandDigest,
            exitCode: 0,
        })

        const denied = await h.runExit(
            h.service.runTask(claims, {
                command: ['curl', 'http://example.test'],
            })
        )
        expect(denied.ok).toBe(false)
        if (!denied.ok) {
            expect(
                (denied.error as RuntimeAppG03PreconditionError).reason
            ).toBe('command_not_allowed')
        }

        h.repo.state.workloadImage = null
        const noImage = await h.runExit(
            h.service.runTask(claims, { command: ['node', 'task.js'] })
        )
        expect(noImage.ok).toBe(false)
        if (!noImage.ok) {
            expect(
                (noImage.error as RuntimeAppG03PreconditionError).reason
            ).toBe('image_unavailable')
        }
        h.repo.state.workloadImage = {
            containerImage: G04_TEST_IMAGE,
            imageDigest: G04_TEST_IMAGE_DIGEST,
        }

        h.engine.taskResult = {
            containerId: 'task-c2',
            exitCode: -1,
            output: 'late',
            truncated: false,
            timedOut: true,
            durationMs: 900,
        }
        const timedOut = await h.run(
            h.service.runTask(claims, {
                command: ['node', 'task.js'],
                timeoutMs: 100,
            })
        )
        expect(timedOut.status).toBe('timed_out')
        expect(timedOut.timedOut).toBe(true)

        // TTL expiry on a still-pending task.
        const expiredTaskId = '77777777-7777-4777-8777-777777777777'
        const base = {
            ...task,
            taskId: expiredTaskId,
            status: 'pending' as const,
            expiresAt: new Date(NOW.getTime() - 1000).toISOString(),
        }
        void base
        const taskRow = h.repo.state.tasks[0]!
        h.repo.state.tasks.push({
            ...taskRow,
            taskId: expiredTaskId,
            status: 'pending',
            output: '',
            expiresAt: new Date(NOW.getTime() - 1000),
            createdAt: NOW,
            updatedAt: NOW,
        })
        const got = await h.run(h.service.getTask(claims, expiredTaskId))
        expect(got.status).toBe('failed')
        expect(got.error).toBe('ttl_expired')
    })
})

describe('G04 port leases service', () => {
    it('allocates, conflicts, checks node holders, releases, GCs and reallocates', async () => {
        const h = makeHarness()
        const lease = await h.run(
            h.portLeases.allocatePortLease(claims, {
                nodeId: 'node_a',
                port: 8080,
                protocol: 'tcp',
                expiresAt: new Date(NOW.getTime() + 60_000),
            })
        )
        expect(lease.status).toBe('active')
        expect(lease.port).toBe(8080)

        const duplicate = await h.runExit(
            h.portLeases.allocatePortLease(claims, {
                nodeId: 'node_a',
                port: 8080,
                protocol: 'tcp',
            })
        )
        expect(duplicate.ok).toBe(false)
        if (!duplicate.ok) {
            expect(duplicate.error).toBeInstanceOf(RuntimeAppG03ConflictError)
            expect((duplicate.error as RuntimeAppG03ConflictError).reason).toBe(
                'port_lease_conflict'
            )
        }

        h.engine.occupiedPorts.add('node_a:9090:udp')
        const nodeConflict = await h.runExit(
            h.portLeases.allocatePortLease(claims, {
                nodeId: 'node_a',
                port: 9090,
                protocol: 'udp',
            })
        )
        expect(nodeConflict.ok).toBe(false)
        if (!nodeConflict.ok) {
            expect(
                (nodeConflict.error as RuntimeAppG03ConflictError).reason
            ).toBe('node_port_conflict')
        }

        const released = await h.run(
            h.portLeases.releasePortLease(claims, lease.id)
        )
        expect(released.status).toBe('released')
        const reallocated = await h.run(
            h.portLeases.allocatePortLease(claims, {
                nodeId: 'node_a',
                port: 8080,
                protocol: 'tcp',
                expiresAt: new Date(NOW.getTime() + 1000),
            })
        )
        expect(reallocated.id).not.toBe(lease.id)
        h.setNow(new Date(NOW.getTime() + 2000))
        const gc = await h.run(h.portLeases.gcPortLeases())
        expect(gc.map((row) => row.id)).toEqual([reallocated.id])
        expect(gc[0]?.status).toBe('expired')
        const afterGc = await h.run(
            h.portLeases.allocatePortLease(claims, {
                nodeId: 'node_a',
                port: 8080,
                protocol: 'tcp',
            })
        )
        expect(afterGc.status).toBe('active')

        const other = testClaims({ sub: 'wl_other' })
        const foreignRelease = await h.runExit(
            h.portLeases.releasePortLease(other, afterGc.id)
        )
        expect(foreignRelease.ok).toBe(false)
        if (!foreignRelease.ok) {
            expect(foreignRelease.error).toBeInstanceOf(
                RuntimeAppG03NotFoundError
            )
        }
    })
})
