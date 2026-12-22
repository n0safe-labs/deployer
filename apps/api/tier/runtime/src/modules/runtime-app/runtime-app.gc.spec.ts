import { describe, expect, it } from 'vitest'

import {
    RuntimeAppG03ConflictError,
    RuntimeAppG03UnavailableError,
} from './runtime-app.g03.errors'
import {
    RUNTIME_APP_GC_LEASE_DEPENDENCY,
    RUNTIME_APP_GC_LEASE_LOST_REASON,
    RUNTIME_APP_GC_LEASE_MANUAL_PATH,
    RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
    RUNTIME_APP_GC_NODE_ADMIN_MANUAL_PATH,
    RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT,
} from './runtime-app.gc.rules'
import {
    GC_NOW,
    GC_ORG_A,
    GC_ORG_B,
    makeAttempt,
    makeGcEngine,
    makeGcHarness,
    makeJob,
    makeLease,
    makeProcess,
    makeScheduleRun,
    makeSecretLease,
    makeStorageLease,
    makeTask,
} from './runtime-app.gc.test-helpers'

describe('RuntimeAppGcService TTL and dry-run', () => {
    it('expires rows at expires_at == now and preserves rows expiring later', async () => {
        const expired = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
            expiresAt: new Date(GC_NOW.getTime()),
        })
        const future = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa2',
            name: 'future',
            expiresAt: new Date(GC_NOW.getTime() + 1),
        })
        const h = makeGcHarness({
            seed: {
                processes: [expired, future],
                jobs: [
                    makeJob({
                        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
                        expiresAt: new Date(GC_NOW.getTime()),
                    }),
                    makeJob({
                        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
                        expiresAt: new Date(GC_NOW.getTime() + 1),
                    }),
                ],
                tasks: [
                    makeTask({
                        taskId: '12121212-1212-4121-8121-121212121211',
                        expiresAt: new Date(GC_NOW.getTime()),
                    }),
                    makeTask({
                        taskId: '12121212-1212-4121-8121-121212121212',
                        expiresAt: new Date(GC_NOW.getTime() + 1),
                    }),
                ],
                jobAttempts: [
                    makeAttempt({
                        jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
                    }),
                ],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('succeeded')
        expect(run.processesExpired).toBe(1)
        expect(run.jobsExpired).toBe(1)
        expect(run.tasksExpired).toBe(1)
        expect(run.finishedAt?.getTime()).toBe(GC_NOW.getTime())
        expect(
            h.repo.state.processes.find((r) => r.id === expired.id)
        ).toMatchObject({
            status: 'stopped',
            lastError: 'ttl_expired',
        })
        expect(
            h.repo.state.processes.find((r) => r.id === future.id)?.status
        ).toBe('running')
        expect(
            h.repo.state.jobs.find((r) => r.id.endsWith('bbbb1'))
        ).toMatchObject({
            status: 'failed',
            error: 'ttl_expired',
        })
        expect(
            h.repo.state.jobs.find((r) => r.id.endsWith('bbbb2'))?.status
        ).toBe('queued')
        expect(h.repo.state.jobAttempts.length).toBe(1)
        expect(h.repo.state.jobAttempts[0]?.status).toBe('expired')
        expect(
            h.repo.state.tasks.find((r) => r.taskId.endsWith('1211'))
        ).toMatchObject({
            status: 'failed',
            error: 'ttl_expired',
        })
        expect(
            h.repo.state.tasks.find((r) => r.taskId.endsWith('1212'))?.status
        ).toBe('running')
        expect(h.repo.state.runs[0]?.status).toBe('succeeded')
        expect(h.repo.state.state.leaseOwner).toBeNull()
    })

    it('dry-run estimate reports candidates, persists a dry_run ledger and mutates nothing', async () => {
        const h = makeGcHarness({
            seed: {
                processes: [
                    makeProcess({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
                jobs: [makeJob({ expiresAt: new Date(GC_NOW.getTime() - 1) })],
                scheduleRuns: [makeScheduleRun({ jobId: null })],
                portLeases: [
                    makeLease({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
                tasks: [
                    makeTask({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
                storageLeases: [
                    makeStorageLease({
                        expiresAt: new Date(GC_NOW.getTime() - 1),
                    }),
                ],
                secretLeases: [
                    makeSecretLease({
                        expiresAt: new Date(GC_NOW.getTime() - 1),
                    }),
                ],
                events: [
                    {
                        sequence: 1,
                        publishedAt: new Date(
                            GC_NOW.getTime() - 200 * 3_600_000
                        ),
                    },
                ],
            },
        })
        const estimate = await h.run(h.service.estimate(GC_NOW))
        expect(estimate.run.trigger).toBe('dry_run')
        expect(estimate.run.dryRun).toBe(true)
        expect(estimate.run.status).toBe('succeeded')
        expect(estimate.counts.processesExpired).toBe(1)
        expect(estimate.counts.jobsExpired).toBe(1)
        expect(estimate.counts.scheduleRunsReconciled).toBe(1)
        expect(estimate.counts.portLeasesExpired).toBe(1)
        expect(estimate.counts.tasksExpired).toBe(1)
        expect(estimate.counts.storageLeasesExpired).toBe(1)
        expect(estimate.counts.secretLeasesExpired).toBe(1)
        expect(estimate.counts.eventsPruned).toBe(1)
        expect(estimate.candidates.processes).toHaveLength(1)
        expect(estimate.candidates.jobs).toHaveLength(1)
        expect(h.repo.state.processes[0]?.status).toBe('running')
        expect(h.repo.state.jobs[0]?.status).toBe('queued')
        expect(h.repo.state.portLeases[0]?.status).toBe('active')
        expect(h.repo.state.events).toHaveLength(1)
        expect(h.repo.state.runs).toHaveLength(1)
        expect(h.repo.state.runs[0]?.dryRun).toBe(true)
        expect(h.repo.state.runs[0]?.trigger).toBe('dry_run')
        expect(h.repo.state.state.leaseOwner).toBeNull()

        const viaRun = await h.run(h.service.run({ now: GC_NOW, dryRun: true }))
        expect(viaRun.dryRun).toBe(true)
        expect(viaRun.trigger).toBe('dry_run')
        expect(h.repo.state.runs).toHaveLength(2)
        expect(h.repo.state.processes[0]?.status).toBe('running')
    })

    it('dry-run refuses honestly when the process engine is unavailable', async () => {
        const h = makeGcHarness({
            engine: null,
            seed: {
                processes: [
                    makeProcess({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
            },
        })
        const estimate = await h.run(h.service.estimate(GC_NOW))
        expect(estimate.run.status).toBe('refused')
        expect(estimate.run.refusalCode).toBe('process_engine_unavailable')
        expect(estimate.run.dependency).toBe('process-engine')
        expect(estimate.run.manualPath).toBeTruthy()
        expect(h.repo.state.processes[0]?.status).toBe('running')
    })

    it('dry-run applies owner/conflict probes to port lease estimates without mutating', async () => {
        const alive = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa11',
            expiresAt: new Date(GC_NOW.getTime() + 60_000),
        })
        const aliveLease = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffe3',
            processId: alive.id,
            expiresAt: new Date(GC_NOW.getTime() - 2_000),
        })
        const remoteLease = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffe4',
            nodeId: 'node-remote',
            expiresAt: new Date(GC_NOW.getTime() - 1_500),
        })
        const deadLease = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffe5',
            port: 8082,
            expiresAt: new Date(GC_NOW.getTime() - 1_000),
        })
        const engine = makeGcEngine()
        engine.occupiedPorts.add('node-a:8082:tcp')
        const h = makeGcHarness({
            engine,
            localNodeId: 'node-a',
            seed: {
                processes: [alive],
                portLeases: [aliveLease, remoteLease, deadLease],
            },
        })
        const estimate = await h.run(h.service.estimate(GC_NOW))
        expect(estimate.counts.portLeasesExpired).toBe(1)
        expect(estimate.candidates.portLeases).toEqual([deadLease.id])
        expect(estimate.run.details.skippedPortLeases).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    leaseId: aliveLease.id,
                    reason: 'owner_alive',
                }),
                expect.objectContaining({
                    leaseId: remoteLease.id,
                    reason: 'node_admin_transport_unavailable',
                    dependency: RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
                }),
            ])
        )
        expect(estimate.run.status).toBe('refused')
        expect(estimate.run.refusalCode).toBe(
            'node_admin_transport_unavailable'
        )
        expect(
            h.repo.state.portLeases.every((row) => row.status === 'active')
        ).toBe(true)
    })

    it('caps dry-run event estimates at batchLimit * maxBatches', async () => {
        const events = Array.from({ length: 5 }, (_, index) => ({
            sequence: index + 1,
            publishedAt: new Date(GC_NOW.getTime() - 200 * 3_600_000),
        }))
        const h = makeGcHarness({ seed: { events } })
        const estimate = await h.run(
            h.service.estimate(GC_NOW, { batchLimit: 2, maxBatches: 2 })
        )
        expect(estimate.counts.eventsPruned).toBe(4)
        expect(estimate.truncated).toBe(true)
        expect(h.repo.state.events).toHaveLength(5)
    })
})

describe('RuntimeAppGcService orphan processes and port leases', () => {
    it('removes only child-labelled orphans and never removes foreign-labelled containers', async () => {
        const engine = makeGcEngine()
        const liveRow = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa3',
            containerId: 'container-live',
            expiresAt: new Date(GC_NOW.getTime() + 60_000),
        })
        const childLabels = {
            'deployer.child': 'true',
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.organization_id': GC_ORG_A,
            'deployer.service_id': '11111111-1111-4111-8111-111111111111',
            'deployer.deployment_id': '22222222-2222-4222-8222-222222222222',
            'deployer.workload_id': 'wl_gc_test',
        }
        engine.containers.set('container-live', {
            id: 'container-live',
            name: 'live',
            labels: childLabels,
            status: 'running',
        })
        engine.containers.set('container-orphan', {
            id: 'container-orphan',
            name: 'orphan',
            labels: { ...childLabels, 'deployer.workload_id': 'wl_gone' },
            status: 'exited',
        })
        engine.containers.set('container-foreign', {
            id: 'container-foreign',
            name: 'foreign',
            labels: {
                ...childLabels,
                'deployer.managed_reason': 'foreign_reason',
            },
            status: 'exited',
        })
        const h = makeGcHarness({
            engine,
            seed: { processes: [liveRow] },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('succeeded')
        expect(run.orphanContainersRemoved).toBe(1)
        expect(engine.containers.has('container-live')).toBe(true)
        expect(engine.containers.has('container-orphan')).toBe(false)
        expect(engine.containers.has('container-foreign')).toBe(true)
        expect(engine.calls).not.toContain('removeProcess:container-live')
        expect(engine.calls).not.toContain('removeProcess:container-foreign')
        expect(
            h.repo.state.audits.some(
                (audit) => audit.action === 'gc.orphan_container.removed'
            )
        ).toBe(true)
    })

    it('paginates process ownership rows when the table exceeds one scan page', async () => {
        const engine = makeGcEngine()
        const childLabels = {
            'deployer.child': 'true',
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.organization_id': GC_ORG_A,
            'deployer.service_id': '11111111-1111-4111-8111-111111111111',
            'deployer.deployment_id': '22222222-2222-4222-8222-222222222222',
            'deployer.workload_id': 'wl_gc_test',
        }
        const base = GC_NOW.getTime() - 1_000_000
        const filler = Array.from(
            { length: RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT },
            (_, index) =>
                makeProcess({
                    id: `filler-${String(index).padStart(5, '0')}`,
                    name: `filler-${String(index)}`,
                    containerId: `unrelated-${String(index)}`,
                    createdAt: new Date(base + index),
                    expiresAt: null,
                })
        )
        const liveRow = makeProcess({
            id: 'last-page-live',
            name: 'live',
            containerId: 'container-live',
            createdAt: new Date(base + RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT),
            expiresAt: new Date(GC_NOW.getTime() + 60_000),
        })
        const orphanRow = makeProcess({
            id: 'last-page-orphan',
            name: 'orphan',
            containerId: 'container-orphan',
            status: 'stopped',
            createdAt: new Date(
                base + RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT + 1
            ),
            expiresAt: null,
        })
        engine.containers.set('container-live', {
            id: 'container-live',
            name: 'live',
            labels: childLabels,
            status: 'running',
        })
        engine.containers.set('container-orphan', {
            id: 'container-orphan',
            name: 'orphan',
            labels: childLabels,
            status: 'exited',
        })
        engine.containers.set('container-foreign', {
            id: 'container-foreign',
            name: 'foreign',
            labels: { ...childLabels, 'deployer.managed_reason': 'foreign' },
            status: 'exited',
        })
        const h = makeGcHarness({
            engine,
            seed: { processes: [...filler, liveRow, orphanRow] },
        })
        const run = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 100, maxBatches: 10 })
        )
        expect(run.status).toBe('succeeded')
        expect(run.orphanContainersRemoved).toBe(1)
        expect(run.truncated).toBe(false)
        expect(engine.containers.has('container-live')).toBe(true)
        expect(engine.containers.has('container-orphan')).toBe(false)
        expect(engine.containers.has('container-foreign')).toBe(true)
        expect(
            h.repo.state.processes.find((row) => row.id === orphanRow.id)
                ?.containerId
        ).toBeNull()
    })

    it('records orphan ownership scan truncation honestly when the page cap is reached', async () => {
        const engine = makeGcEngine()
        const childLabels = {
            'deployer.child': 'true',
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.organization_id': GC_ORG_A,
            'deployer.service_id': '11111111-1111-4111-8111-111111111111',
            'deployer.deployment_id': '22222222-2222-4222-8222-222222222222',
            'deployer.workload_id': 'wl_gc_test',
        }
        const base = GC_NOW.getTime() - 1_000_000
        const filler = Array.from(
            { length: RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT },
            (_, index) =>
                makeProcess({
                    id: `capped-filler-${String(index).padStart(5, '0')}`,
                    name: `capped-${String(index)}`,
                    containerId: `unrelated-${String(index)}`,
                    createdAt: new Date(base + index),
                    expiresAt: null,
                })
        )
        const orphanRow = makeProcess({
            id: 'capped-orphan',
            name: 'orphan',
            containerId: 'container-orphan',
            status: 'stopped',
            createdAt: new Date(
                base + RUNTIME_APP_GC_ORPHAN_ROW_SCAN_LIMIT + 1
            ),
            expiresAt: null,
        })
        engine.containers.set('container-orphan', {
            id: 'container-orphan',
            name: 'orphan',
            labels: childLabels,
            status: 'exited',
        })
        const h = makeGcHarness({
            engine,
            seed: { processes: [...filler, orphanRow] },
        })
        const run = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 100, maxBatches: 1 })
        )
        expect(run.status).toBe('partial')
        expect(run.refusalCode).toBe('orphan_ownership_scan_truncated')
        expect(run.truncated).toBe(true)
        expect(run.orphanContainersRemoved).toBe(0)
        expect(engine.containers.has('container-orphan')).toBe(true)
        expect(engine.calls).not.toContain('listChildProcesses')
        expect(
            h.repo.state.processes.find((row) => row.id === orphanRow.id)
                ?.containerId
        ).toBe('container-orphan')
    })

    it('records orphan removal failure honestly as partial and never counts it removed', async () => {
        const engine = makeGcEngine()
        const labels = {
            'deployer.child': 'true',
            'deployer.managed_reason': 'runtime_app_child',
            'deployer.organization_id': GC_ORG_A,
            'deployer.service_id': '11111111-1111-4111-8111-111111111111',
            'deployer.deployment_id': '22222222-2222-4222-8222-222222222222',
            'deployer.workload_id': 'wl_gone',
        }
        engine.containers.set('container-orphan', {
            id: 'container-orphan',
            name: 'orphan',
            labels,
            status: 'exited',
        })
        engine.failRemoveIds.add('container-orphan')
        const h = makeGcHarness({ engine })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('partial')
        expect(run.orphanContainersRemoved).toBe(0)
        expect(run.refusalCode).toBe('orphan_remove_failed')
        expect(run.dependency).toBe('process-engine')
        expect(engine.containers.has('container-orphan')).toBe(true)
    })

    it('records engine list failure as typed dependency partial, never success', async () => {
        const engine = makeGcEngine()
        engine.failList = true
        const h = makeGcHarness({ engine })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('partial')
        expect(run.orphanContainersRemoved).toBe(0)
        expect(run.refusalCode).toBe('process_engine_unavailable')
        expect(run.dependency).toBe('process-engine')
        expect(run.manualPath).toBeTruthy()
    })

    it('records absent engine as dependency refusal and preserves expiring port leases', async () => {
        const h = makeGcHarness({
            engine: null,
            seed: {
                portLeases: [
                    makeLease({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('partial')
        expect(run.portLeasesExpired).toBe(0)
        expect(run.dependency).toBe('process-engine')
        expect(h.repo.state.portLeases[0]?.status).toBe('active')
    })

    it('preserves expired port leases when owner process is alive or container is running', async () => {
        const processAlive = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa4',
            containerId: null,
            expiresAt: new Date(GC_NOW.getTime() + 60_000),
        })
        const processWithContainer = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa5',
            name: 'container-owner',
            containerId: 'container-alive',
            expiresAt: new Date(GC_NOW.getTime() - 1),
            status: 'stopped',
        })
        const leaseOwnedAlive = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
            processId: processAlive.id,
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const leaseOwnedContainer = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
            port: 8081,
            processId: processWithContainer.id,
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const engine = makeGcEngine()
        engine.containers.set('container-alive', {
            id: 'container-alive',
            name: 'alive',
            labels: {},
            status: 'running',
        })
        const h = makeGcHarness({
            engine,
            seed: {
                processes: [processAlive, processWithContainer],
                portLeases: [leaseOwnedAlive, leaseOwnedContainer],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('succeeded')
        expect(run.portLeasesExpired).toBe(0)
        expect(h.repo.state.portLeases[0]?.status).toBe('active')
        expect(h.repo.state.portLeases[1]?.status).toBe('active')
        expect(
            h.repo.state.audits.filter(
                (audit) =>
                    audit.action === 'gc.port_lease.skipped' &&
                    audit.reason === 'owner_alive'
            ).length
        ).toBe(2)
    })

    it('skips an expired lease with dependency when container inspect fails', async () => {
        const owner = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa6',
            status: 'stopped',
            containerId: 'container-probe-fail',
            expiresAt: new Date(GC_NOW.getTime() - 10_000),
        })
        const lease = makeLease({
            processId: owner.id,
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const engine = makeGcEngine()
        engine.failInspect = true
        const h = makeGcHarness({
            engine,
            seed: { processes: [owner], portLeases: [lease] },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('partial')
        expect(run.portLeasesExpired).toBe(0)
        expect(run.refusalCode).toBe('owner_alive_probe_unavailable')
        expect(run.dependency).toBe('process-engine')
        expect(h.repo.state.portLeases[0]?.status).toBe('active')
        expect(run.details.skippedPortLeases).toEqual([
            {
                leaseId: lease.id,
                reason: 'owner_alive_probe_unavailable',
                dependency: 'process-engine',
            },
        ])
    })

    it('expires dead-owner leases and records conflict metadata without reclaiming a live port silently', async () => {
        const engine = makeGcEngine()
        engine.occupiedPorts.add('node-a:8080:tcp')
        const lease = makeLease({ expiresAt: new Date(GC_NOW.getTime() - 1) })
        const h = makeGcHarness({
            engine,
            localNodeId: 'node-a',
            seed: { portLeases: [lease] },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('succeeded')
        expect(run.portLeasesExpired).toBe(1)
        expect(h.repo.state.portLeases[0]).toMatchObject({
            status: 'expired',
            reason: 'owner_dead_conflict',
        })
        const audit = h.repo.state.audits.find(
            (entry) => entry.action === 'gc.port_lease.expired'
        )
        expect(audit?.metadata).toMatchObject({ conflictDetected: true })
    })

    it('records findPortConflicts failure as typed dependency partial and preserves lease', async () => {
        const engine = makeGcEngine()
        engine.failConflict = true
        const h = makeGcHarness({
            engine,
            seed: {
                portLeases: [
                    makeLease({ expiresAt: new Date(GC_NOW.getTime() - 1) }),
                ],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('partial')
        expect(run.portLeasesExpired).toBe(0)
        expect(run.refusalCode).toBe('port_conflict_probe_unavailable')
        expect(run.dependency).toBe('process-engine')
        expect(h.repo.state.portLeases[0]?.status).toBe('active')
    })

    it('skips remote-node port leases with node-admin-transport dependency', async () => {
        const engine = makeGcEngine()
        const lease = makeLease({
            nodeId: 'node-remote',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const h = makeGcHarness({
            engine,
            localNodeId: 'node-local',
            seed: {
                portLeases: [lease],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('partial')
        expect(run.portLeasesExpired).toBe(0)
        expect(run.refusalCode).toBe('node_admin_transport_unavailable')
        expect(run.dependency).toBe(RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY)
        expect(run.manualPath).toBe(RUNTIME_APP_GC_NODE_ADMIN_MANUAL_PATH)
        expect(h.repo.state.portLeases[0]?.status).toBe('active')
        expect(run.details.skippedPortLeases).toEqual([
            {
                leaseId: lease.id,
                reason: 'node_admin_transport_unavailable',
                dependency: RUNTIME_APP_GC_NODE_ADMIN_DEPENDENCY,
            },
        ])
        expect(
            engine.calls.some((call) => call.startsWith('inspectProcess'))
        ).toBe(false)
        expect(
            engine.calls.some((call) => call.startsWith('findPortConflicts'))
        ).toBe(false)
    })

    it('paginates past owner-alive expired port leases without starving later leases or spamming audits', async () => {
        const alive = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa10',
            expiresAt: new Date(GC_NOW.getTime() + 60_000),
        })
        const skippedA = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff1',
            processId: alive.id,
            expiresAt: new Date(GC_NOW.getTime() - 3_000),
        })
        const skippedB = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff2',
            port: 8081,
            processId: alive.id,
            expiresAt: new Date(GC_NOW.getTime() - 2_000),
        })
        const dead = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-fffffffffff3',
            port: 8082,
            expiresAt: new Date(GC_NOW.getTime() - 1_000),
        })
        const h = makeGcHarness({
            seed: {
                processes: [alive],
                portLeases: [skippedA, skippedB, dead],
            },
        })
        const run = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 1, maxBatches: 3 })
        )
        expect(run.status).toBe('succeeded')
        expect(run.portLeasesExpired).toBe(1)
        expect(run.truncated).toBe(false)
        expect(
            h.repo.state.portLeases.find((row) => row.id === dead.id)?.status
        ).toBe('expired')
        expect(
            h.repo.state.portLeases.find((row) => row.id === skippedA.id)
                ?.status
        ).toBe('active')
        expect(
            h.repo.state.portLeases.find((row) => row.id === skippedB.id)
                ?.status
        ).toBe('active')
        const skippedAudits = h.repo.state.audits.filter(
            (audit) =>
                audit.action === 'gc.port_lease.skipped' &&
                audit.reason === 'owner_alive'
        )
        expect(skippedAudits).toHaveLength(2)
        for (const lease of [skippedA, skippedB]) {
            expect(
                skippedAudits.filter((audit) => audit.resourceId === lease.id)
            ).toHaveLength(1)
        }
    })

    it('marks port lease GC truncated only when unprocessed expired leases remain', async () => {
        const first = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffe1',
            expiresAt: new Date(GC_NOW.getTime() - 2_000),
        })
        const second = makeLease({
            id: 'ffffffff-ffff-4fff-8fff-ffffffffffe2',
            port: 8081,
            expiresAt: new Date(GC_NOW.getTime() - 1_000),
        })
        const h = makeGcHarness({
            seed: { portLeases: [first, second] },
        })
        const capped = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 1, maxBatches: 1 })
        )
        expect(capped.portLeasesExpired).toBe(1)
        expect(capped.truncated).toBe(true)
        expect(
            h.repo.state.portLeases.find((row) => row.id === second.id)?.status
        ).toBe('active')
        const resumed = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 1, maxBatches: 1 })
        )
        expect(resumed.portLeasesExpired).toBe(1)
        expect(resumed.truncated).toBe(false)
    })
})

describe('RuntimeAppGcService schedule/storage/secret/events', () => {
    it('reconciles orphan schedule runs from terminal jobs and missing jobs', async () => {
        const completedRun = makeScheduleRun({
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd1',
            jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
        })
        const failedRun = makeScheduleRun({
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd2',
            jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
        })
        const cancelledRun = makeScheduleRun({
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd3',
            jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
        })
        const missingRun = makeScheduleRun({
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd4',
            jobId: null,
        })
        const activeRun = makeScheduleRun({
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd5',
            jobId: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
        })
        const externalRun = makeScheduleRun({
            id: 'dddddddd-dddd-4ddd-8ddd-ddddddddddd6',
            jobId: null,
            externalProvider: 'kubernetes',
            externalClusterId: 'cluster-a',
            externalNamespace: 'default',
            externalName: 'health-cron-1',
            externalUid: 'k8s-uid-1',
            externalStatus: 'active',
        })
        const h = makeGcHarness({
            seed: {
                scheduleRuns: [
                    completedRun,
                    failedRun,
                    cancelledRun,
                    missingRun,
                    activeRun,
                    externalRun,
                ],
                jobs: [
                    makeJob({
                        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
                        status: 'completed',
                    }),
                    makeJob({
                        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
                        status: 'failed',
                        error: 'boom',
                    }),
                    makeJob({
                        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb3',
                        status: 'cancelled',
                    }),
                    makeJob({
                        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb5',
                        status: 'queued',
                        expiresAt: new Date(GC_NOW.getTime() + 60_000),
                    }),
                ],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('succeeded')
        expect(run.scheduleRunsReconciled).toBe(4)
        const byId = (id: string) =>
            h.repo.state.scheduleRuns.find((r) => r.id === id)
        expect(byId(completedRun.id)).toMatchObject({
            status: 'succeeded',
            error: null,
        })
        expect(byId(failedRun.id)).toMatchObject({
            status: 'failed',
            error: 'boom',
        })
        expect(byId(cancelledRun.id)).toMatchObject({
            status: 'failed',
            error: 'job_terminal',
        })
        expect(byId(missingRun.id)).toMatchObject({
            status: 'failed',
            error: 'job_missing',
        })
        expect(byId(activeRun.id)?.status).toBe('enqueued')
        expect(byId(externalRun.id)).toMatchObject({
            status: 'enqueued',
            error: null,
            finishedAt: null,
        })
        expect(
            h.repo.state.audits.some(
                (audit) => audit.resourceId === externalRun.id
            )
        ).toBe(false)
    })

    it('expires storage and secret leases with guarded status updates', async () => {
        const active = makeStorageLease()
        const revoked = makeStorageLease({
            id: '13131313-1313-4131-8131-131313131314',
            status: 'revoked',
        })
        const secretActive = makeSecretLease()
        const secretUsed = makeSecretLease({
            id: '15151515-1515-4151-8151-151515151516',
            status: 'used',
        })
        const secretFuture = makeSecretLease({
            id: '16161616-1616-4161-8161-161616161616',
            expiresAt: new Date(GC_NOW.getTime() + 1),
        })
        const h = makeGcHarness({
            seed: {
                storageLeases: [active, revoked],
                secretLeases: [secretActive, secretUsed, secretFuture],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.storageLeasesExpired).toBe(1)
        expect(run.secretLeasesExpired).toBe(2)
        expect(h.repo.state.storageLeases[0]?.status).toBe('expired')
        expect(h.repo.state.storageLeases[1]?.status).toBe('revoked')
        expect(h.repo.state.secretLeases[0]?.status).toBe('expired')
        expect(h.repo.state.secretLeases[1]?.status).toBe('expired')
        expect(h.repo.state.secretLeases[2]?.status).toBe('active')
    })

    it('prunes old events only, bounded by batch limit and max batches', async () => {
        const old = (sequence: number) => ({
            sequence,
            publishedAt: new Date(GC_NOW.getTime() - 200 * 3_600_000),
        })
        const recent = {
            sequence: 99,
            publishedAt: new Date(GC_NOW.getTime() - 1 * 3_600_000),
        }
        const h = makeGcHarness({
            seed: { events: [old(1), old(2), old(3), recent] },
        })
        const first = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 2, maxBatches: 1 })
        )
        expect(first.eventsPruned).toBe(2)
        expect(first.truncated).toBe(true)
        expect(h.repo.state.events.map((e) => e.sequence)).toEqual([3, 99])
        const second = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 2, maxBatches: 1 })
        )
        expect(second.eventsPruned).toBe(1)
        expect(second.truncated).toBe(false)
        expect(h.repo.state.events.map((e) => e.sequence)).toEqual([99])
    })

    it('uses each row tenant in audit rows across organizations', async () => {
        const h = makeGcHarness({
            seed: {
                processes: [
                    makeProcess({
                        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa7',
                        organizationId: GC_ORG_A,
                        expiresAt: new Date(GC_NOW.getTime() - 1),
                    }),
                    makeProcess({
                        id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa8',
                        name: 'other',
                        organizationId: GC_ORG_B,
                        expiresAt: new Date(GC_NOW.getTime() - 1),
                    }),
                ],
            },
        })
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.processesExpired).toBe(2)
        const processAudits = h.repo.state.audits.filter(
            (audit) => audit.action === 'gc.process.expired'
        )
        expect(
            processAudits.map((audit) => audit.organizationId).sort()
        ).toEqual([GC_ORG_A, GC_ORG_B])
    })
})

describe('RuntimeAppGcService batching and guarded updates', () => {
    it('bounds batches, sets truncated, and resumes remaining rows next run', async () => {
        const makeExpired = (index: number) =>
            makeProcess({
                id: `aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa${String(index)}`,
                name: `p${String(index)}`,
                expiresAt: new Date(GC_NOW.getTime() - (10 - index) * 1000),
            })
        const h = makeGcHarness({
            seed: {
                processes: [makeExpired(1), makeExpired(2), makeExpired(3)],
            },
        })
        const first = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 2, maxBatches: 1 })
        )
        expect(first.processesExpired).toBe(2)
        expect(first.truncated).toBe(true)
        expect(first.batches).toBeGreaterThanOrEqual(1)
        const second = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 2, maxBatches: 1 })
        )
        expect(second.processesExpired).toBe(1)
        expect(second.truncated).toBe(false)
        expect(
            h.repo.state.processes.filter((row) => row.status === 'stopped')
        ).toHaveLength(3)
    })

    it('does not overwrite a concurrently restarted process row', async () => {
        const process = makeProcess({
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const h = makeGcHarness({ seed: { processes: [process] } })
        const original = h.repo.listExpiredProcesses.bind(h.repo)
        h.repo.listExpiredProcesses = async (now, limit) => {
            const rows = await original(now, limit)
            h.repo.state.processes[0] = {
                ...h.repo.state.processes[0]!,
                status: 'running',
                expiresAt: new Date(GC_NOW.getTime() + 60_000),
            }
            return rows
        }
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.processesExpired).toBe(0)
        expect(h.repo.state.processes[0]?.status).toBe('running')
        expect(h.repo.state.processes[0]?.lastError).toBeNull()
    })
})

describe('RuntimeAppGcService lease and store failures', () => {
    it('acquires and releases the global lease; manual run refuses 409 gc_lease_held while held', async () => {
        const h = makeGcHarness()
        const claimed = await h.run(h.service.run({ now: GC_NOW }))
        expect(claimed.status).toBe('succeeded')
        expect(h.repo.state.state.leaseOwner).toBeNull()

        h.repo.state.state = {
            ...h.repo.state.state,
            leaseOwner: 'other-worker',
            leaseExpiresAt: new Date(GC_NOW.getTime() + 60_000),
        }
        await expect(
            h.run(h.service.run({ now: GC_NOW }))
        ).rejects.toBeInstanceOf(RuntimeAppG03ConflictError)
        await expect(
            h.run(h.service.run({ now: GC_NOW }))
        ).rejects.toMatchObject({ reason: 'gc_lease_held', statusCode: 409 })
    })

    it('takes over a stale lease after expiry and old owner cannot release the new lease', async () => {
        const h = makeGcHarness()
        const staleNow = GC_NOW
        const claimed = await h.repo.claimLease({
            owner: 'old-owner',
            now: staleNow,
            leaseMs: 1000,
        })
        expect(claimed).toBe(true)
        expect(
            await h.repo.claimLease({
                owner: 'other',
                now: new Date(staleNow.getTime() + 999),
                leaseMs: 1000,
            })
        ).toBe(false)
        expect(
            await h.repo.claimLease({
                owner: 'new-owner',
                now: new Date(staleNow.getTime() + 1000),
                leaseMs: 1000,
            })
        ).toBe(true)
        expect(
            await h.repo.releaseLease({
                owner: 'old-owner',
                now: new Date(staleNow.getTime() + 1001),
            })
        ).toBe(false)
        expect(h.repo.state.state.leaseOwner).toBe('new-owner')
        expect(
            await h.repo.releaseLease({
                owner: 'new-owner',
                now: new Date(staleNow.getTime() + 1002),
            })
        ).toBe(true)
        expect(h.repo.state.state.leaseOwner).toBeNull()
    })

    it('maps store failures to typed 503 runtime_store_unavailable and finishes the run failed', async () => {
        const h = makeGcHarness()
        h.repo.state.failSelectors.add('listExpiredProcesses')
        const error = await h
            .run(h.service.run({ now: GC_NOW }))
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeAppG03UnavailableError)
        expect(error).toMatchObject({
            reason: 'runtime_store_unavailable',
            statusCode: 503,
        })
        expect(h.repo.state.runs[0]?.status).toBe('failed')
        expect(h.repo.state.state.leaseOwner).toBeNull()
    })

    it('renews the lease during a long run and blocks another runner while the lease is valid', async () => {
        const process1 = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa21',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const process2 = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa22',
            name: 'p2',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const process3 = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa23',
            name: 'p3',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const h = makeGcHarness({
            leaseMs: 1_000,
            seed: { processes: [process1, process2, process3] },
        })
        let renewCalls = 0
        const originalRenew = h.repo.renewLease.bind(h.repo)
        h.repo.renewLease = async (input) => {
            renewCalls += 1
            return originalRenew(input)
        }
        let marked = 0
        const originalMark = h.repo.markProcessExpired.bind(h.repo)
        h.repo.markProcessExpired = async (input) => {
            const updated = await originalMark(input)
            marked += 1
            if (marked === 1) {
                h.setNow(new Date(GC_NOW.getTime() + 900))
            }
            return updated
        }
        let listCalls = 0
        let secondRunnerBlocked = false
        const originalList = h.repo.listExpiredProcesses.bind(h.repo)
        h.repo.listExpiredProcesses = async (now, limit) => {
            const rows = await originalList(now, limit)
            listCalls += 1
            if (listCalls === 2) {
                h.setNow(new Date(GC_NOW.getTime() + 1_500))
                const claimedBySecond = await h.repo.claimLease({
                    owner: 'second-runner',
                    now: h.now(),
                    leaseMs: 1_000,
                })
                secondRunnerBlocked = !claimedBySecond
            }
            return rows
        }
        const run = await h.run(
            h.service.run({ now: GC_NOW, batchLimit: 1, maxBatches: 3 })
        )
        expect(run.status).toBe('succeeded')
        expect(run.processesExpired).toBe(3)
        expect(renewCalls).toBeGreaterThan(1)
        expect(listCalls).toBeGreaterThanOrEqual(3)
        expect(secondRunnerBlocked).toBe(true)
        expect(h.repo.state.state.leaseOwner).toBeNull()
    })

    it('stops on lease loss mid-run and persists actual partial counts with gc_lease_lost', async () => {
        const process1 = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa31',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const process2 = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa32',
            name: 'p2',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const job = makeJob({
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb9',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const h = makeGcHarness({
            leaseMs: 1_000,
            seed: { processes: [process1, process2], jobs: [job] },
        })
        const originalMark = h.repo.markProcessExpired.bind(h.repo)
        h.repo.markProcessExpired = async (input) => {
            const updated = await originalMark(input)
            h.repo.state.state = {
                ...h.repo.state.state,
                leaseOwner: 'rival-runner',
                leaseExpiresAt: new Date(GC_NOW.getTime() + 60_000),
            }
            return updated
        }
        const run = await h.run(h.service.run({ now: GC_NOW }))
        expect(run.status).toBe('failed')
        expect(run.processesExpired).toBe(1)
        expect(run.jobsExpired).toBe(0)
        expect(run.refusalCode).toBe(RUNTIME_APP_GC_LEASE_LOST_REASON)
        expect(run.dependency).toBe(RUNTIME_APP_GC_LEASE_DEPENDENCY)
        expect(run.manualPath).toBe(RUNTIME_APP_GC_LEASE_MANUAL_PATH)
        expect(
            h.repo.state.processes.filter((row) => row.status === 'stopped')
        ).toHaveLength(1)
        expect(
            h.repo.state.processes.find((row) => row.id === process2.id)?.status
        ).toBe('running')
        expect(h.repo.state.jobs.find((row) => row.id === job.id)?.status).toBe(
            'queued'
        )
        expect(
            h.repo.state.audits.filter(
                (audit) => audit.action === 'gc.process.expired'
            )
        ).toHaveLength(1)
        expect(h.repo.state.state.leaseOwner).toBe('rival-runner')
    })

    it('persists committed counts when a mid-run exception interrupts the GC pass', async () => {
        const process = makeProcess({
            id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaa41',
            expiresAt: new Date(GC_NOW.getTime() - 1),
        })
        const job1 = makeJob({
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb1',
            expiresAt: new Date(GC_NOW.getTime() - 2_000),
        })
        const job2 = makeJob({
            id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbb2',
            expiresAt: new Date(GC_NOW.getTime() - 1_000),
        })
        const h = makeGcHarness({
            seed: { processes: [process], jobs: [job1, job2] },
        })
        let expireCalls = 0
        const originalExpire = h.repo.expireJob.bind(h.repo)
        h.repo.expireJob = async (input) => {
            expireCalls += 1
            if (expireCalls === 2) {
                throw new Error('mid-run failure')
            }
            return originalExpire(input)
        }
        const error = await h
            .run(h.service.run({ now: GC_NOW }))
            .catch((cause: unknown) => cause)
        expect(error).toBeInstanceOf(RuntimeAppG03UnavailableError)
        const persisted = h.repo.state.runs[0]
        expect(persisted).toMatchObject({
            status: 'failed',
            processesExpired: 1,
            jobsExpired: 1,
            error: 'runtime_store_unavailable',
            refusalCode: 'runtime_store_unavailable',
            dependency: 'platform-database',
        })
        expect(persisted?.manualPath).toBeTruthy()
        expect(
            h.repo.state.audits.filter(
                (audit) => audit.action === 'gc.process.expired'
            )
        ).toHaveLength(1)
        expect(
            h.repo.state.audits.filter(
                (audit) => audit.action === 'gc.job.expired'
            )
        ).toHaveLength(1)
        expect(h.repo.state.state.leaseOwner).toBeNull()
    })
})
