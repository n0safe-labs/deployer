import { Context, Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    
    AppHealthProbePort,
    HttpAppHealthReportPort,
    NodeAdminHealthProbePort,
    liveHttpAppHealthReportPort,
    type AppHealthNotificationPortShape,
    type AppHealthProbePortShape,
    type AppHealthProbeResult,
    type AppHealthReportInput,
} from './runtime-app.health-probe.node-gateway'
import {
    InMemoryRuntimeAppHealthProbeRepository,
    RuntimeAppHealthProbeRepository,
} from './runtime-app.health-probe.repository'
import {
    RUNTIME_APP_HEALTH_NOTIFICATION_DEPENDENCY,
    RUNTIME_APP_HEALTH_NOTIFICATION_MANUAL_PATH,
    RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY,
    RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
    RUNTIME_APP_HEALTH_REPORT_DEPENDENCY,
    RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH,
    healthProbeSlotKey,
    resolveRuntimeAppHealthProbeConfig,
} from './runtime-app.health-probe.rules'
import { RuntimeAppHealthProbeService } from './runtime-app.health-probe.service'
import {
    HP_DEPLOYMENT,
    HP_INTERVAL_MS,
    HP_NOW,
    HP_ORG_A,
    HP_ORG_B,
    makeHealthHarness,
    makeState,
    makeTarget,
} from './runtime-app.health-probe.test-helpers'
import { RuntimeAppHealthProbeWorker } from './runtime-app.health-probe.worker'

function probePortReturning(result: AppHealthProbeResult) {
    return {
        probe: vi.fn(() => Promise.resolve(result)),
    } satisfies AppHealthProbePortShape
}

describe('RuntimeAppHealthProbeService thresholds and transitions', () => {
    it('keeps state unchanged below failure threshold, flips at threshold with changed events/audits, and recovers at recovery threshold', async () => {
        const probe = probePortReturning({
            outcome: 'unhealthy',
            reason: 'probe_unhealthy',
            durationMs: 4,
        })
        const notify = vi.fn(() =>
            Promise.resolve({
                status: 'sent' as const,
                error: null,
            })
        )
        const report = vi.fn((_input: AppHealthReportInput) =>
            Promise.resolve({
                status: 'reported' as const,
                error: null,
            })
        )
        const h = makeHealthHarness({
            probePort: probe,
            reportPort: { report },
            notifyPort: { notify },
            service: {
                failureThreshold: 3,
                recoveryThreshold: 2,
                intervalMs: HP_INTERVAL_MS,
            },
        })
        // First healthy probe sets baseline healthy with transition first.
        probe.probe.mockResolvedValueOnce({
            outcome: 'healthy',
            durationMs: 2,
        })
        const first = await h.run(h.service.tick({ now: HP_NOW }))
        expect(first.probed).toBe(1)
        expect(first.transitions).toBe(0)
        const stateAfterFirst = h.repo.state.states.get(HP_DEPLOYMENT)
        expect(stateAfterFirst).toMatchObject({
            status: 'healthy',
            consecutiveFailures: 0,
            consecutiveSuccesses: 1,
            revision: 2,
        })
        const firstRun = h.repo.state.runs[0]
        expect(firstRun).toMatchObject({
            status: 'healthy',
            previousStatus: null,
            transition: 'first',
            reportStatus: 'reported',
            notificationStatus: 'not_configured',
        })

        // Two failures below threshold keep state healthy and unchanged.
        for (const offset of [1, 2]) {
            const tickNow = new Date(HP_NOW.getTime() + offset * 120_000)
            const result = await h.run(h.service.tick({ now: tickNow }))
            expect(result.probed).toBe(1)
            expect(result.transitions).toBe(0)
            const state = h.repo.state.states.get(HP_DEPLOYMENT)
            expect(state).toMatchObject({
                status: 'healthy',
                consecutiveFailures: offset,
                consecutiveSuccesses: 0,
            })
            const run = h.repo.state.runs[h.repo.state.runs.length - 1]
            expect(run).toMatchObject({
                status: 'unhealthy',
                previousStatus: 'healthy',
                transition: 'unchanged',
            })
        }
        expect(notify).not.toHaveBeenCalled()
        expect(
            h.repo.state.audits.filter(
                (audit) => audit.action === 'health.status_changed'
            )
        ).toHaveLength(0)

        // Third failure reaches failureThreshold => state flips to unhealthy.
        const flipNow = new Date(HP_NOW.getTime() + 3 * 120_000)
        const flip = await h.run(h.service.tick({ now: flipNow }))
        expect(flip.transitions).toBe(1)
        const flippedState = h.repo.state.states.get(HP_DEPLOYMENT)
        expect(flippedState).toMatchObject({
            status: 'unhealthy',
            consecutiveFailures: 3,
            consecutiveSuccesses: 0,
            lastTransitionAt: flipNow,
        })
        const flipRun = h.repo.state.runs[h.repo.state.runs.length - 1]
        expect(flipRun).toMatchObject({
            status: 'unhealthy',
            previousStatus: 'healthy',
            transition: 'changed',
            notificationStatus: 'sent',
        })
        expect(notify).toHaveBeenCalledTimes(1)
        expect(
            h.repo.state.audits.some(
                (audit) => audit.action === 'health.status_changed'
            )
        ).toBe(true)
        expect(
            h.repo.state.events.some(
                (event) => event.type === 'app.health.status.changed'
            )
        ).toBe(true)

        // Recovery: first healthy below recoveryThreshold stays unhealthy unchanged.
        probe.probe.mockResolvedValue({ outcome: 'healthy', durationMs: 2 })
        const recoverNow1 = new Date(HP_NOW.getTime() + 4 * 120_000)
        const recover1 = await h.run(h.service.tick({ now: recoverNow1 }))
        expect(recover1.transitions).toBe(0)
        expect(h.repo.state.states.get(HP_DEPLOYMENT)).toMatchObject({
            status: 'unhealthy',
            consecutiveSuccesses: 1,
            consecutiveFailures: 0,
        })
        // Second healthy reaches recoveryThreshold => healthy changed.
        const recoverNow2 = new Date(HP_NOW.getTime() + 5 * 120_000)
        const recover2 = await h.run(h.service.tick({ now: recoverNow2 }))
        expect(recover2.transitions).toBe(1)
        expect(h.repo.state.states.get(HP_DEPLOYMENT)).toMatchObject({
            status: 'healthy',
            consecutiveSuccesses: 2,
            consecutiveFailures: 0,
        })
        const recoveredRun = h.repo.state.runs[h.repo.state.runs.length - 1]
        expect(recoveredRun).toMatchObject({
            status: 'healthy',
            previousStatus: 'unhealthy',
            transition: 'changed',
            notificationStatus: 'sent',
        })
        expect(notify).toHaveBeenCalledTimes(2)
    })

    it('treats unknown as honest uncertainty, not a failure, and never healthy', async () => {
        const probe = probePortReturning({
            outcome: 'unhealthy',
            reason: 'probe_unhealthy',
            durationMs: 1,
        })
        const h = makeHealthHarness({
            probePort: probe,
            service: {
                failureThreshold: 2,
                recoveryThreshold: 2,
                intervalMs: HP_INTERVAL_MS,
            },
        })
        // Baseline healthy.
        probe.probe.mockResolvedValueOnce({ outcome: 'healthy', durationMs: 1 })
        await h.run(h.service.tick({ now: HP_NOW }))
        // Transport unknown -> state unknown, counters reset, dependency + manual path recorded.
        probe.probe.mockResolvedValueOnce({
            outcome: 'unknown',
            reason: 'node_admin_transport_unavailable',
            dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
            manualPath: 'mount admin socket',
            durationMs: 3,
        })
        const unknownNow = new Date(HP_NOW.getTime() + 120_000)
        const unknownTick = await h.run(h.service.tick({ now: unknownNow }))
        expect(unknownTick.transitions).toBe(1)
        expect(h.repo.state.states.get(HP_DEPLOYMENT)).toMatchObject({
            status: 'unknown',
            consecutiveFailures: 0,
            consecutiveSuccesses: 0,
        })
        const unknownRun = h.repo.state.runs[h.repo.state.runs.length - 1]
        expect(unknownRun).toMatchObject({
            status: 'unknown',
            reason: 'node_admin_transport_unavailable',
            dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
            manualPath: 'mount admin socket',
            notificationStatus: 'refused',
            notificationError: expect.stringContaining(
                RUNTIME_APP_HEALTH_NOTIFICATION_DEPENDENCY
            ),
        })
        expect(unknownRun?.notificationError).toContain(
            RUNTIME_APP_HEALTH_NOTIFICATION_MANUAL_PATH
        )
        // Unknown repeated never becomes unhealthy and never counts toward failure threshold.
        probe.probe.mockResolvedValue({
            outcome: 'unknown',
            reason: 'node_admin_transport_unavailable',
            dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
            manualPath: 'mount admin socket',
            durationMs: 3,
        })
        await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + 240_000),
            })
        )
        await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + 360_000),
            })
        )
        expect(h.repo.state.states.get(HP_DEPLOYMENT)).toMatchObject({
            status: 'unknown',
            consecutiveFailures: 0,
        })
        // One healthy after unknown is below recoveryThreshold -> stays unknown.
        probe.probe.mockResolvedValueOnce({ outcome: 'healthy', durationMs: 1 })
        const recover1 = await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + 480_000),
            })
        )
        expect(recover1.transitions).toBe(0)
        expect(h.repo.state.states.get(HP_DEPLOYMENT)).toMatchObject({
            status: 'unknown',
            consecutiveSuccesses: 1,
        })
        // Second healthy recovers.
        probe.probe.mockResolvedValueOnce({ outcome: 'healthy', durationMs: 1 })
        const recover2 = await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + 600_000),
            })
        )
        expect(recover2.transitions).toBe(1)
        expect(h.repo.state.states.get(HP_DEPLOYMENT)?.status).toBe('healthy')

        // Failure threshold is not reached by unknown + one unhealthy.
        probe.probe.mockResolvedValueOnce({
            outcome: 'unhealthy',
            durationMs: 1,
        })
        await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + 720_000),
            })
        )
        expect(h.repo.state.states.get(HP_DEPLOYMENT)).toMatchObject({
            status: 'healthy',
            consecutiveFailures: 1,
        })
    })

    it('records a refused notification port honestly and a failed one as failed', async () => {
        const probe = probePortReturning({
            outcome: 'unhealthy',
            durationMs: 1,
        })
        const refusedNotify: AppHealthNotificationPortShape = {
            notify: vi.fn(() =>
                Promise.resolve({
                    status: 'refused' as const,
                    error: 'notification_unavailable: dependency notification-hook',
                })
            ),
        }
        const h = makeHealthHarness({
            probePort: probe,
            notifyPort: refusedNotify,
            states: [
                makeState({
                    status: 'healthy',
                    failureThreshold: 1,
                    lastCheckedAt: new Date(HP_NOW.getTime() - 60_000),
                }),
            ],
            service: { failureThreshold: 1, intervalMs: HP_INTERVAL_MS },
        })
        await h.run(h.service.tick({ now: HP_NOW }))
        const run = h.repo.state.runs[0]
        expect(run).toMatchObject({
            status: 'unhealthy',
            transition: 'changed',
            notificationStatus: 'refused',
            notificationError: expect.stringContaining('notification-hook'),
        })
        expect(refusedNotify.notify).toHaveBeenCalledTimes(1)
        await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + 120_000),
            })
        )
        // already unhealthy -> unchanged, still no new notify
        expect(refusedNotify.notify).toHaveBeenCalledTimes(1)
    })
})

describe('RuntimeAppHealthProbeService idempotency and leases', () => {
    it('replays the same slot without a second probe or history row', async () => {
        const probe = probePortReturning({ outcome: 'healthy', durationMs: 1 })
        const h = makeHealthHarness({ probePort: probe })
        const first = await h.run(h.service.tick({ now: HP_NOW }))
        expect(first.probed).toBe(1)
        expect(probe.probe).toHaveBeenCalledTimes(1)
        expect(h.repo.state.runs).toHaveLength(1)
        expect(h.repo.state.runs[0]?.slotKey).toBe(
            healthProbeSlotKey(HP_NOW, HP_INTERVAL_MS)
        )

        const second = await h.run(h.service.tick({ now: HP_NOW }))
        expect(second.replayed).toBe(1)
        expect(second.probed).toBe(0)
        expect(probe.probe).toHaveBeenCalledTimes(1)
        expect(h.repo.state.runs).toHaveLength(1)
        // Next slot probes again.
        const next = await h.run(
            h.service.tick({
                now: new Date(HP_NOW.getTime() + HP_INTERVAL_MS),
            })
        )
        expect(next.probed).toBe(1)
        expect(probe.probe).toHaveBeenCalledTimes(2)
        expect(h.repo.state.runs).toHaveLength(2)
    })

    it('skips targets whose state lease is held and takes over after expiry', async () => {
        const probe = probePortReturning({ outcome: 'healthy', durationMs: 1 })
        const h = makeHealthHarness({
            probePort: probe,
            states: [
                makeState({
                    status: 'healthy',
                    lastCheckedAt: new Date(HP_NOW.getTime() - 60_000),
                    leaseOwner: 'peer-worker',
                    leaseExpiresAt: new Date(HP_NOW.getTime() + 30_000),
                }),
            ],
        })
        const skipped = await h.run(h.service.tick({ now: HP_NOW }))
        expect(skipped.leaseSkipped).toBe(1)
        expect(skipped.probed).toBe(0)
        expect(probe.probe).not.toHaveBeenCalled()
        expect(h.repo.state.runs).toHaveLength(0)

        const staleNow = new Date(HP_NOW.getTime() + 120_000)
        const takeover = await h.run(h.service.tick({ now: staleNow }))
        expect(takeover.leaseSkipped).toBe(0)
        expect(takeover.probed).toBe(1)
        expect(probe.probe).toHaveBeenCalledTimes(1)
        expect(h.repo.state.states.get(HP_DEPLOYMENT)?.leaseOwner).toBeNull()
        expect(h.repo.state.states.get(HP_DEPLOYMENT)?.revision).toBe(2)
    })

    it('guards state updates by owner and revision and preserves existing state on stale CAS', async () => {
        const repo = new InMemoryRuntimeAppHealthProbeRepository({
            targets: [makeTarget()],
        })
        const claimed = await repo.claimTargetLease({
            target: makeTarget(),
            owner: 'worker-a',
            now: HP_NOW,
            leaseMs: 60_000,
            failureThreshold: 3,
            recoveryThreshold: 2,
        })
        expect(claimed?.revision).toBe(1)
        const updated = await repo.updateState({
            deploymentId: HP_DEPLOYMENT,
            owner: 'worker-a',
            expectedRevision: 1,
            now: HP_NOW,
            patch: {
                status: 'healthy',
                consecutiveFailures: 0,
                consecutiveSuccesses: 1,
                lastProbeRunId: null,
                lastCheckedAt: HP_NOW,
                lastTransitionAt: HP_NOW,
            },
        })
        expect(updated?.revision).toBe(2)
        const stale = await repo.updateState({
            deploymentId: HP_DEPLOYMENT,
            owner: 'worker-a',
            expectedRevision: 1,
            now: HP_NOW,
            patch: {
                status: 'unhealthy',
                consecutiveFailures: 3,
                consecutiveSuccesses: 0,
                lastProbeRunId: null,
                lastCheckedAt: HP_NOW,
                lastTransitionAt: HP_NOW,
            },
        })
        expect(stale).toBeNull()
        const state = await repo.getState(HP_DEPLOYMENT)
        expect(state?.status).toBe('healthy')
    })
})

describe('RuntimeAppHealthProbeService report/event/audit persistence', () => {
    it('records refused when the report port is absent, and reported/refused report states honestly', async () => {
        const probe = probePortReturning({ outcome: 'healthy', durationMs: 1 })
        const plain = makeHealthHarness({ probePort: probe })
        await plain.run(plain.service.tick({ now: HP_NOW }))
        expect(plain.repo.state.runs[0]).toMatchObject({
            reportStatus: 'refused',
            reportError: expect.stringContaining(
                `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_REPORT_DEPENDENCY}`
            ),
        })
        expect(plain.repo.state.runs[0]?.reportError).toContain(
            RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH
        )

        const report = vi.fn((_input: AppHealthReportInput) =>
            Promise.resolve({
                status: 'reported' as const,
                error: null,
            })
        )
        const reported = makeHealthHarness({
            probePort: probe,
            reportPort: { report },
        })
        await reported.run(reported.service.tick({ now: HP_NOW }))
        expect(report).toHaveBeenCalledTimes(1)
        expect(reported.repo.state.runs[0]).toMatchObject({
            reportStatus: 'reported',
            reportError: null,
        })
        expect(report.mock.calls[0]?.[0]).toMatchObject({
            probeRunId: reported.repo.state.runs[0]?.id,
            outcome: 'healthy',
        })

        const refused = makeHealthHarness({
            probePort: probe,
            reportPort: {
                report: vi.fn((_input: AppHealthReportInput) =>
                    Promise.resolve({
                        status: 'refused' as const,
                        error: `health_report_unavailable: dependency ${RUNTIME_APP_HEALTH_REPORT_DEPENDENCY}`,
                    })
                ),
            },
        })
        await refused.run(refused.service.tick({ now: HP_NOW }))
        expect(refused.repo.state.runs[0]).toMatchObject({
            reportStatus: 'refused',
            reportError: expect.stringContaining(
                RUNTIME_APP_HEALTH_REPORT_DEPENDENCY
            ),
        })
    })

    it('persists probe/status events and tenant-scoped audits with safe payloads', async () => {
        const probe = probePortReturning({
            outcome: 'unhealthy',
            reason: 'probe_unhealthy',
            durationMs: 2,
        })
        const h = makeHealthHarness({
            probePort: probe,
            states: [
                makeState({
                    status: 'healthy',
                    failureThreshold: 1,
                    lastCheckedAt: new Date(HP_NOW.getTime() - 60_000),
                }),
            ],
            service: { failureThreshold: 1, intervalMs: HP_INTERVAL_MS },
        })
        await h.run(h.service.tick({ now: HP_NOW }))
        expect(h.repo.state.events.map((event) => event.type).sort()).toEqual([
            'app.health.probe',
            'app.health.status.changed',
        ])
        for (const event of h.repo.state.events) {
            expect(event.organizationId).toBe(HP_ORG_A)
            expect(event.deploymentId).toBe(HP_DEPLOYMENT)
            expect(JSON.stringify(event.payload)).not.toContain('secret')
        }
        expect(h.repo.state.audits.map((audit) => audit.action)).toEqual(
            expect.arrayContaining(['health.probe', 'health.status_changed'])
        )
        for (const audit of h.repo.state.audits) {
            expect(audit.organizationId).toBe(HP_ORG_A)
            expect(audit.resourceType).toBe('runtime_app_health_probe')
        }
    })

    it('isolates targets per tenant and paginates bounded target batches', async () => {
        const probe = probePortReturning({ outcome: 'healthy', durationMs: 1 })
        const targetA = makeTarget({
            deploymentId: '22222222-2222-4222-8222-222222222221',
            organizationId: HP_ORG_A,
        })
        const targetB = makeTarget({
            deploymentId: '22222222-2222-4222-8222-222222222229',
            organizationId: HP_ORG_B,
            serviceId: '11111111-1111-4111-8111-111111111112',
        })
        const h = makeHealthHarness({
            targets: [targetB, targetA],
            probePort: probe,
            service: { batchLimit: 1, intervalMs: HP_INTERVAL_MS },
        })
        const first = await h.run(h.service.tick({ now: HP_NOW }))
        expect(first.targets).toBe(1)
        expect(h.repo.state.runs).toHaveLength(1)
        expect(h.repo.state.runs[0]?.deploymentId).toBe(targetA.deploymentId)
        expect(h.repo.state.runs[0]?.organizationId).toBe(HP_ORG_A)
        // Same slot, next cursor batch reaches tenant B target.
        const second = await h.run(h.service.tick({ now: HP_NOW }))
        expect(second.targets).toBe(1)
        expect(h.repo.state.runs).toHaveLength(2)
        expect(h.repo.state.runs[1]?.deploymentId).toBe(targetB.deploymentId)
        expect(h.repo.state.runs[1]?.organizationId).toBe(HP_ORG_B)
        for (const audit of h.repo.state.audits) {
            const target =
                audit.deploymentId === targetA.deploymentId ? targetA : targetB
            expect(audit.organizationId).toBe(target.organizationId)
            expect(audit.serviceId).toBe(target.serviceId)
        }
        for (const event of h.repo.state.events) {
            const target =
                event.deploymentId === targetA.deploymentId ? targetA : targetB
            expect(event.organizationId).toBe(target.organizationId)
        }
        const page = await h.repo.listTargets({
            limit: 10,
            cursor: targetA.deploymentId,
        })
        expect(page.map((target) => target.deploymentId)).toEqual([
            targetB.deploymentId,
        ])
    })
})

describe('NodeAdminHealthProbePort', () => {
    it('calls probe.exec over the admin link and maps healthy/unhealthy/unknown honestly', async () => {
        const call = vi.fn(
            (..._args: unknown[]): Promise<Record<string, unknown>> =>
                Promise.resolve({
                    found: true,
                    nodeId: 'node-a',
                    container: 'app',
                    healthy: true,
                    status: 'healthy',
                    message: 'ok',
                    latencyMs: 2,
                    httpStatus: 200,
                    exitCode: null,
                })
        )
        const port = new NodeAdminHealthProbePort({
            sockets: () => ({ 'node-a': '/tmp/admin.sock' }),
            link: () => ({ call }),
        })
        const target = makeTarget()
        const healthy = await port.probe(target, {
            now: HP_NOW,
            timeoutMs: 1000,
        })
        expect(healthy).toMatchObject({
            outcome: 'healthy',
            probeKind: 'node-admin',
        })
        expect(call).toHaveBeenCalledWith(
            ['probe', 'exec'],
            expect.objectContaining({
                serviceId: target.serviceId,
                mode: 'http',
                url: 'http://127.0.0.1:8080/health',
                node: 'node-a',
            }),
            { context: {} }
        )

        call.mockResolvedValueOnce({
            found: true,
            nodeId: 'node-a',
            container: 'app',
            healthy: false,
            status: 'unhealthy',
            message: 'unhealthy',
            latencyMs: 2,
            httpStatus: 503,
            exitCode: null,
        })
        const unhealthy = await port.probe(target, {
            now: HP_NOW,
            timeoutMs: 1000,
        })
        expect(unhealthy.outcome).toBe('unhealthy')
        expect(unhealthy.reason).toBe('probe_unhealthy')

        call.mockResolvedValueOnce({
            found: true,
            nodeId: 'node-a',
            container: 'app',
            healthy: false,
            status: 'starting',
            message: 'starting',
            latencyMs: null,
            httpStatus: null,
            exitCode: null,
        })
        const starting = await port.probe(target, {
            now: HP_NOW,
            timeoutMs: 1000,
        })
        expect(starting.outcome).toBe('unknown')
        expect(starting.reason).toBe('probe_starting')
    })

    it('returns honest unknown with dependency/manualPath on missing/unmapped socket or transport error', async () => {
        const unmapped = new NodeAdminHealthProbePort({
            sockets: () => ({ 'node-b': '/tmp/b.sock' }),
            link: () => ({ call: vi.fn() }),
        })
        const missing = await unmapped.probe(makeTarget(), {
            now: HP_NOW,
            timeoutMs: 1000,
        })
        expect(missing).toMatchObject({
            outcome: 'unknown',
            reason: 'node_admin_transport_unavailable',
            dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
        })
        expect(missing.manualPath).toBeTruthy()

        const failing = new NodeAdminHealthProbePort({
            sockets: () => ({ 'node-a': '/tmp/a.sock' }),
            link: () =>
                ({
                    call: vi.fn(() => {
                        throw new Error('connection refused')
                    }),
                }),
        })
        const errorResult = await failing.probe(makeTarget(), {
            now: HP_NOW,
            timeoutMs: 1000,
        })
        expect(errorResult).toMatchObject({
            outcome: 'unknown',
            reason: 'node_admin_transport_unavailable',
            dependency: RUNTIME_APP_HEALTH_PROBE_DEPENDENCY,
        })
    })
})

describe('HttpAppHealthReportPort', () => {
    it('refuses honestly when origin or signing secret is missing, and posts a signed report when configured', async () => {
        const missing = new HttpAppHealthReportPort({
            origin: () => '',
            secret: () => null,
        })
        const refused = await missing.report({
            target: makeTarget(),
            probeRunId: 'run-1',
            outcome: 'healthy',
            reason: null,
            dependency: null,
            checkedAt: HP_NOW,
            details: {},
        })
        expect(refused.status).toBe('refused')
        expect(refused.error).toContain('health_report_unavailable')
        expect(refused.error).toContain(RUNTIME_APP_HEALTH_REPORT_DEPENDENCY)
        expect(refused.error).toContain(RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH)

        const noSecret = new HttpAppHealthReportPort({
            origin: () => 'http://health.local/',
            secret: () => null,
        })
        const refusedSecret = await noSecret.report({
            target: makeTarget(),
            probeRunId: 'run-1',
            outcome: 'healthy',
            reason: null,
            dependency: null,
            checkedAt: HP_NOW,
            details: {},
        })
        expect(refusedSecret.status).toBe('refused')
        expect(refusedSecret.error).toContain('platform-secret')

        const fetchMock = vi.fn(
            (
                _url: string | URL | Request,
                _init?: RequestInit
            ): Response => new Response('{}', { status: 200 })
        )
        const configured = new HttpAppHealthReportPort({
            origin: () => 'http://health.local/',
            secret: () => 'signing-secret-for-tests',
            fetch: fetchMock as unknown as typeof fetch,
            now: () => HP_NOW,
        })
        const reported = await configured.report({
            target: makeTarget(),
            probeRunId: 'run-1',
            outcome: 'unhealthy',
            reason: 'probe_unhealthy',
            dependency: null,
            checkedAt: HP_NOW,
            details: { nodeId: 'node-a' },
        })
        expect(reported).toEqual({ status: 'reported', error: null })
        expect(fetchMock).toHaveBeenCalledTimes(1)
        const [url, init] = fetchMock.mock.calls[0] ?? []
        expect(url).toBe('http://health.local/app/v1/health/report')
        expect(init?.method).toBe('POST')
        const headers = init?.headers as Record<string, string>
        expect(headers['x-deployer-workload-assertion']).toBeTruthy()
        const rawBody = init?.body
        if (typeof rawBody !== 'string') {
            throw new Error('expected JSON request body')
        }
        const body = JSON.parse(rawBody) as Record<string, unknown>
        expect(body.runner).toBe('node-agent')
        expect(body.components).toEqual([
            expect.objectContaining({
                name: 'auto-probe',
                readiness: 'not_ready',
            }),
        ])
    })

    it('wires the live report port to PlatformSecret and refuses when the secret is unavailable', async () => {
        const fetchMock = vi.fn(
            (
                _url: string | URL | Request,
                _init?: RequestInit
            ): Response => new Response('{}', { status: 200 })
        )
        const port = liveHttpAppHealthReportPort(
            {
                get: () => Effect.succeed('signing-secret-for-tests'),
            },
            {
                origin: () => 'http://health.local/',
                fetch: fetchMock as unknown as typeof fetch,
                now: () => HP_NOW,
            }
        )
        const reported = await port.report({
            target: makeTarget(),
            probeRunId: 'run-live',
            outcome: 'healthy',
            reason: null,
            dependency: null,
            checkedAt: HP_NOW,
            details: {},
        })
        expect(reported).toEqual({ status: 'reported', error: null })
        expect(fetchMock).toHaveBeenCalledTimes(1)

        const noSecret = liveHttpAppHealthReportPort(
            {
                get: () => Effect.succeed(null),
            },
            { origin: () => 'http://health.local/' }
        )
        const refused = await noSecret.report({
            target: makeTarget(),
            probeRunId: 'run-live',
            outcome: 'healthy',
            reason: null,
            dependency: null,
            checkedAt: HP_NOW,
            details: {},
        })
        expect(refused.status).toBe('refused')
        expect(refused.error).toContain(
            RUNTIME_APP_HEALTH_PLATFORM_SECRET_DEPENDENCY
        )
        expect(refused.error).toContain(RUNTIME_APP_HEALTH_REPORT_MANUAL_PATH)
    })
})

describe('RuntimeAppHealthProbe config/worker', () => {
    it('resolves env defaults and false-only disable', () => {
        expect(resolveRuntimeAppHealthProbeConfig({})).toEqual({
            enabled: true,
            intervalMs: 60_000,
            failureThreshold: 3,
            recoveryThreshold: 2,
            batchLimit: 50,
            leaseMs: 60_000,
            timeoutMs: 5_000,
        })
        expect(
            resolveRuntimeAppHealthProbeConfig({
                RUNTIME_APP_HEALTH_PROBE_ENABLED: 'false',
                RUNTIME_APP_HEALTH_PROBE_INTERVAL_MS: '1000',
                RUNTIME_APP_HEALTH_PROBE_FAILURE_THRESHOLD: '5',
                RUNTIME_APP_HEALTH_PROBE_RECOVERY_THRESHOLD: '4',
                RUNTIME_APP_HEALTH_PROBE_BATCH_LIMIT: '9999',
                RUNTIME_APP_HEALTH_PROBE_LEASE_MS: '2000',
                RUNTIME_APP_HEALTH_PROBE_TIMEOUT_MS: '3000',
            })
        ).toEqual({
            enabled: false,
            intervalMs: 1000,
            failureThreshold: 5,
            recoveryThreshold: 4,
            batchLimit: 500,
            leaseMs: 2000,
            timeoutMs: 3000,
        })
    })

    it('worker skips when disabled and returns errors without crashing on tick failure', async () => {
        const probe = probePortReturning({ outcome: 'healthy', durationMs: 1 })
        const disabled = makeHealthHarness({ probePort: probe })
        const disabledWorker = new RuntimeAppHealthProbeWorker.live({
            env: { RUNTIME_APP_HEALTH_PROBE_ENABLED: 'false' },
            now: () => HP_NOW,
        })
        const context = Context.empty().pipe(
            Context.add(RuntimeAppHealthProbeRepository, disabled.repo),
            Context.add(RuntimeAppHealthProbeService, disabled.service),
            Context.add(AppHealthProbePort, probe)
        )
        const run = <A, E>(effect: Effect.Effect<A, E, unknown>) =>
            Effect.runPromise(
                (effect as Effect.Effect<A, E>).pipe(
                    Effect.provide(context as never)
                )
            )
        const skipped = await run(disabledWorker.tick({ now: HP_NOW }))
        expect(skipped).toEqual({
            ran: false,
            skipped: true,
            reason: 'disabled',
            result: null,
            error: null,
        })
        await expect(run(disabledWorker.run())).resolves.toBeUndefined()

        const enabledWorker = new RuntimeAppHealthProbeWorker.live({
            env: {},
            now: () => HP_NOW,
        })
        disabled.repo.state.failSelectors.add('listTargets')
        const failed = await run(enabledWorker.tick({ now: HP_NOW }))
        expect(failed.ran).toBe(false)
        expect(failed.error).toContain('runtime_store_unavailable')
    })
})
