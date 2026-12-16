import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import {
    RUNTIME_HEALTH_MAX_DETAILS_BYTES,
    type WorkloadAssertionClaims,
} from '@deployer/runtime-app-contracts'
import type { RuntimeHealthReportRow } from '@deployer/schema/global/health/health'

import {
    HealthRuntimeAppRepository,
    type HealthRuntimeAppCheckRow,
    type HealthRuntimeAppRepositoryShape,
} from './runtime-app.repository'
import {
    HealthRuntimeAppService,
    RuntimeAppInvalidArgumentError,
    RuntimeAppUnavailableError,
    RuntimeHealthPayloadTooLargeError,
    RuntimeHealthUnsupportedRunnerError,
} from './runtime-app.service'

import type {
    RuntimeHealthComponent,
    RuntimeHealthReportInput,
} from './health-report.model'

const NOW = 1_800_000_000
const ENV_ID = '00000000-0000-4000-8000-000000000002'
const OTHER_ENV_ID = '00000000-0000-4000-8000-000000000009'

const claims: WorkloadAssertionClaims = {
    v: 1,
    kind: 'workload-delegation',
    aud: 'health',
    sub: 'wl_1',
    serviceId: 'svc_1',
    deploymentId: 'dep_1',
    node: 'node_a',
    projectId: 'prj_1',
    organizationId: 'org_1',
    environment: 'production',
    environmentId: ENV_ID,
    scopes: ['identity', 'health.read', 'health.report'],
    act: 'node-agent',
    jti: 'jti_1',
    requestId: 'req_1',
    traceparent: null,
    iat: NOW,
    exp: NOW + 60,
}

const otherClaims: WorkloadAssertionClaims = {
    ...claims,
    serviceId: 'svc_2',
    deploymentId: 'dep_2',
    environment: 'staging',
    environmentId: OTHER_ENV_ID,
    organizationId: 'org_2',
}

const service = new HealthRuntimeAppService.live()

async function failureOf<A, E>(effect: Effect.Effect<A, E>): Promise<E> {
    const exit = await Effect.runPromiseExit(effect)
    expect(Exit.isFailure(exit)).toBe(true)
    if (Exit.isFailure(exit)) return Cause.squash(exit.cause) as E
    throw new Error('unreachable')
}

function createClock(initialIso = '2026-12-15T10:00:00.000Z') {
    let current = new Date(initialIso)
    return {
        now: () => new Date(current),
        advance(ms: number) {
            current = new Date(current.getTime() + ms)
        },
    }
}

function reportInput(
    overrides: Partial<RuntimeHealthReportInput> = {}
): RuntimeHealthReportInput {
    return {
        runner: 'node-agent',
        components: [
            {
                name: 'api',
                liveness: 'alive',
                readiness: 'ready',
                dependencies: [{ name: 'db', status: 'healthy' }],
            },
        ],
        ...overrides,
    }
}

function memoryRepository(
    clock: ReturnType<typeof createClock>,
    options: {
        readonly rows?: readonly RuntimeHealthReportRow[]
        readonly probe?: (
            claims: WorkloadAssertionClaims
        ) => HealthRuntimeAppCheckRow | null
    } = {}
) {
    const reports = [...(options.rows ?? [])]
    let counter = 0

    const owned = (
        row: RuntimeHealthReportRow,
        value: WorkloadAssertionClaims
    ) =>
        row.organizationId === value.organizationId &&
        row.serviceId === value.serviceId &&
        row.deploymentId === value.deploymentId &&
        row.environmentId === value.environmentId &&
        row.environment === value.environment

    const repository: HealthRuntimeAppRepositoryShape = {
        service: () => Promise.resolve(null),
        probe: (value) => Promise.resolve(options.probe?.(value) ?? null),
        latestReport: (value) => {
            const rows = reports
                .filter((row) => owned(row, value))
                .sort(
                    (a, b) =>
                        b.receivedAt.getTime() - a.receivedAt.getTime() ||
                        (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
                )
            return Promise.resolve(rows[0] ?? null)
        },
        insertReport: (value, report, transition, previousReadiness) => {
            counter += 1
            const inserted: RuntimeHealthReportRow = {
                id: `rep_${String(counter).padStart(4, '0')}`,
                organizationId: value.organizationId,
                projectId: value.projectId,
                serviceId: value.serviceId,
                deploymentId: value.deploymentId,
                environmentId: value.environmentId,
                environment: value.environment,
                nodeId: value.node,
                runner: report.runner,
                liveness: report.liveness,
                readiness: report.readiness,
                previousReadiness,
                transition,
                components: [...report.components],
                dependencies: [...report.dependencies],
                details: report.details ?? null,
                reportedAt: report.reportedAt,
                receivedAt: clock.now(),
            }
            reports.push(inserted)
            return Promise.resolve(inserted)
        },
        listReports: (value, query) => {
            let rows = reports
                .filter((row) => owned(row, value))
                .sort(
                    (a, b) =>
                        b.receivedAt.getTime() - a.receivedAt.getTime() ||
                        (a.id < b.id ? 1 : a.id > b.id ? -1 : 0)
                )
            const cursor = query.cursor ?? null
            if (cursor !== null) {
                rows = rows.filter(
                    (row) =>
                        row.receivedAt.getTime() <
                            cursor.receivedAt.getTime() ||
                        (row.receivedAt.getTime() ===
                            cursor.receivedAt.getTime() &&
                            row.id < cursor.id)
                )
            }
            return Promise.resolve(rows.slice(0, query.limit + 1))
        },
    }
    return { repository, reports }
}

describe('HealthRuntimeAppService', () => {
    it('context echoes the verified workload claims', async () => {
        const result = await Effect.runPromise(service.context(claims))
        expect(result).toEqual({
            service: 'health',
            audience: 'health',
            organizationId: 'org_1',
            projectId: 'prj_1',
            environmentId: ENV_ID,
            environment: 'production',
            deploymentId: 'dep_1',
            serviceId: 'svc_1',
            workloadId: 'wl_1',
            scopes: ['identity', 'health.read', 'health.report'],
            requestId: 'req_1',
            traceparent: null,
        })
        expect(result.scopes).not.toBe(claims.scopes)
    })

    it('returns the latest check for the asserted service and environment', async () => {
        const repository: HealthRuntimeAppRepositoryShape = {
            service: vi.fn(() =>
                Promise.resolve({
                    status: 'healthy' as const,
                    checkedAt: new Date('2026-12-15T10:00:00.000Z'),
                })
            ),
            latestReport: () => Promise.resolve(null),
            insertReport: () => Promise.reject(new Error('unused')),
            listReports: () => Promise.resolve([]),
            probe: () => Promise.resolve(null),
        }
        const result = await Effect.runPromise(
            service
                .service(claims)
                .pipe(
                    Effect.provideService(
                        HealthRuntimeAppRepository,
                        repository
                    )
                )
        )
        expect(result).toEqual({
            serviceId: 'svc_1',
            status: 'healthy',
            checkedAt: '2026-12-15T10:00:00.000Z',
        })
        expect(repository.service).toHaveBeenCalledWith(claims)
    })

    it('reports honest unknown when no health check exists', async () => {
        const result = await Effect.runPromise(
            service.service(claims).pipe(
                Effect.provideService(HealthRuntimeAppRepository, {
                    service: () => Promise.resolve(null),
                    latestReport: () => Promise.resolve(null),
                    insertReport: () => Promise.reject(new Error('unused')),
                    listReports: () => Promise.resolve([]),
                    probe: () => Promise.resolve(null),
                })
            )
        )
        expect(result).toEqual({
            serviceId: 'svc_1',
            status: 'unknown',
            checkedAt: null,
        })
    })

    it('fails UNAVAILABLE when the repository throws', async () => {
        const failure = await failureOf(
            service.service(claims).pipe(
                Effect.provideService(HealthRuntimeAppRepository, {
                    service: () => Promise.reject(new Error('db down')),
                    latestReport: () => Promise.resolve(null),
                    insertReport: () => Promise.reject(new Error('unused')),
                    listReports: () => Promise.resolve([]),
                    probe: () => Promise.resolve(null),
                })
            )
        )
        expect(failure).toBeInstanceOf(RuntimeAppUnavailableError)
        if (failure instanceof RuntimeAppUnavailableError) {
            expect(failure.code).toBe('UNAVAILABLE')
            expect(failure.reason).toBe('domain_unavailable')
        }
    })

    describe('report', () => {
        it('stores a report with claims tenant context and derived summary', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const live = new HealthRuntimeAppService.live({
                now: clock.now,
            })
            const forged = {
                ...reportInput({
                    details: { note: 'api ok' },
                }),
                organizationId: 'org_forged',
                serviceId: 'svc_forged',
                deploymentId: 'dep_forged',
                environment: 'forged',
                environmentId: OTHER_ENV_ID,
            } as unknown as RuntimeHealthReportInput
            const result = await Effect.runPromise(
                live
                    .report(claims, forged)
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )
            )
            expect(result).toMatchObject({
                id: 'rep_0001',
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                environmentId: ENV_ID,
                runner: 'node-agent',
                liveness: 'alive',
                readiness: 'ready',
                transition: 'first',
                previousReadiness: null,
                dependencies: [{ name: 'db', status: 'healthy' }],
                details: { note: 'api ok' },
                reportedAt: clock.now().toISOString(),
                receivedAt: clock.now().toISOString(),
            })
            expect(memory.reports[0]).toMatchObject({
                organizationId: 'org_1',
                projectId: 'prj_1',
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                environmentId: ENV_ID,
                nodeId: 'node_a',
            })
        })

        it('classifies first -> changed -> unchanged transitions across reports', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const live = new HealthRuntimeAppService.live({
                now: clock.now,
            })
            const run = (input: RuntimeHealthReportInput) =>
                Effect.runPromise(
                    live
                        .report(claims, input)
                        .pipe(
                            Effect.provideService(
                                HealthRuntimeAppRepository,
                                memory.repository
                            )
                        )
                )

            const ready = await run(reportInput())
            expect(ready).toMatchObject({
                transition: 'first',
                previousReadiness: null,
                readiness: 'ready',
            })

            clock.advance(1000)
            const degraded = await run(
                reportInput({
                    components: [
                        {
                            name: 'api',
                            liveness: 'alive',
                            readiness: 'degraded',
                        },
                    ],
                })
            )
            expect(degraded).toMatchObject({
                transition: 'changed',
                previousReadiness: 'ready',
                readiness: 'degraded',
            })

            clock.advance(1000)
            const unchanged = await run(
                reportInput({
                    components: [
                        {
                            name: 'api',
                            liveness: 'alive',
                            readiness: 'degraded',
                        },
                    ],
                })
            )
            expect(unchanged).toMatchObject({
                transition: 'unchanged',
                previousReadiness: 'degraded',
                readiness: 'degraded',
            })
        })

        it('uses an explicit reportedAt timestamp when provided', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const live = new HealthRuntimeAppService.live({
                now: clock.now,
            })
            const result = await Effect.runPromise(
                live
                    .report(
                        claims,
                        reportInput({
                            reportedAt: '2026-12-15T09:00:00.000Z',
                        })
                    )
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )
            )
            expect(result.reportedAt).toBe('2026-12-15T09:00:00.000Z')
            expect(result.receivedAt).toBe(clock.now().toISOString())
        })

        it('rejects an unsupported runner with FAILED_PRECONDITION without touching storage', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const latestReport = vi.fn(memory.repository.latestReport)
            const repository = {
                ...memory.repository,
                latestReport,
            }
            const failure = await failureOf(
                service
                    .report(claims, reportInput({ runner: 'bogus-runner' }))
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            repository
                        )
                    )
            )
            expect(failure).toBeInstanceOf(RuntimeHealthUnsupportedRunnerError)
            if (failure instanceof RuntimeHealthUnsupportedRunnerError) {
                expect(failure.code).toBe('FAILED_PRECONDITION')
                expect(failure.reason).toBe('unsupported_runner')
            }
            expect(latestReport).not.toHaveBeenCalled()
        })

        it('rejects details over 16KiB and total input over 64KiB as PAYLOAD_TOO_LARGE', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const input = (value: RuntimeHealthReportInput) =>
                service
                    .report(claims, value)
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )

            const detailsFailure = await failureOf(
                input(
                    reportInput({
                        details: {
                            blob: 'x'.repeat(
                                RUNTIME_HEALTH_MAX_DETAILS_BYTES + 1
                            ),
                        },
                    })
                )
            )
            expect(detailsFailure).toBeInstanceOf(
                RuntimeHealthPayloadTooLargeError
            )

            const components: RuntimeHealthComponent[] = Array.from(
                { length: 32 },
                (_, index) => ({
                    name: `component-${String(index)}`,
                    liveness: 'alive',
                    readiness: 'ready',
                    details: { blob: 'x'.repeat(2500) },
                })
            )
            const totalFailure = await failureOf(
                input(reportInput({ components }))
            )
            expect(totalFailure).toBeInstanceOf(
                RuntimeHealthPayloadTooLargeError
            )
            if (totalFailure instanceof RuntimeHealthPayloadTooLargeError) {
                expect(totalFailure.reason).toBe('payload_too_large')
            }
        })

        it('maps latestReport and insertReport failures to UNAVAILABLE', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const latestFailure = await failureOf(
                service.report(claims, reportInput()).pipe(
                    Effect.provideService(HealthRuntimeAppRepository, {
                        ...memory.repository,
                        latestReport: () =>
                            Promise.reject(new Error('db down')),
                    })
                )
            )
            expect(latestFailure).toBeInstanceOf(RuntimeAppUnavailableError)

            const insertFailure = await failureOf(
                service.report(claims, reportInput()).pipe(
                    Effect.provideService(HealthRuntimeAppRepository, {
                        ...memory.repository,
                        insertReport: () =>
                            Promise.reject(new Error('db down')),
                    })
                )
            )
            expect(insertFailure).toBeInstanceOf(RuntimeAppUnavailableError)
            if (insertFailure instanceof RuntimeAppUnavailableError) {
                expect(insertFailure.reason).toBe('domain_unavailable')
            }
        })
    })

    describe('history', () => {
        it('is honest unknown/none when no report or probe exists', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const live = new HealthRuntimeAppService.live({ now: clock.now })
            const page = await Effect.runPromise(
                live
                    .history(claims, {})
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )
            )
            expect(page).toEqual({
                serviceId: 'svc_1',
                deploymentId: 'dep_1',
                environment: 'production',
                state: 'unknown',
                source: 'none',
                latestReport: null,
                latestProbe: {
                    status: 'unknown',
                    checkedAt: null,
                    source: 'none',
                },
                reports: [],
                nextCursor: null,
                truncated: false,
                generatedAt: clock.now().toISOString(),
            })
        })

        it('maps probe-only states honestly', async () => {
            const clock = createClock()
            const checkedAt = new Date('2026-12-15T09:00:00.000Z')
            const live = new HealthRuntimeAppService.live({ now: clock.now })
            const run = (status: HealthRuntimeAppCheckRow['status']) =>
                Effect.runPromise(
                    live.history(claims, { limit: 10 }).pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memoryRepository(clock, {
                                probe: (value) =>
                                    value.serviceId === claims.serviceId &&
                                    value.environmentId === claims.environmentId
                                        ? { status, checkedAt }
                                        : null,
                            }).repository
                        )
                    )
                )
            await expect(run('healthy')).resolves.toMatchObject({
                state: 'ready',
                source: 'probe',
                latestReport: null,
                latestProbe: {
                    status: 'healthy',
                    checkedAt: checkedAt.toISOString(),
                    source: 'probe',
                },
            })
            await expect(run('unhealthy')).resolves.toMatchObject({
                state: 'not_ready',
                source: 'probe',
            })
            await expect(run('starting')).resolves.toMatchObject({
                state: 'unknown',
                source: 'probe',
            })
            await expect(run('unknown')).resolves.toMatchObject({
                state: 'unknown',
                source: 'probe',
            })
        })

        it('prefers the latest report over the probe and pages newest-first with an opaque cursor', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock, {
                probe: () => ({
                    status: 'healthy',
                    checkedAt: new Date('2026-12-15T09:00:00.000Z'),
                }),
            })
            const live = new HealthRuntimeAppService.live({ now: clock.now })
            const runReport = (input: RuntimeHealthReportInput) =>
                Effect.runPromise(
                    live
                        .report(claims, input)
                        .pipe(
                            Effect.provideService(
                                HealthRuntimeAppRepository,
                                memory.repository
                            )
                        )
                )
            await runReport(reportInput())
            clock.advance(1000)
            await runReport(
                reportInput({
                    components: [
                        {
                            name: 'api',
                            liveness: 'alive',
                            readiness: 'degraded',
                        },
                    ],
                })
            )
            clock.advance(1000)
            await runReport(
                reportInput({
                    components: [
                        {
                            name: 'api',
                            liveness: 'alive',
                            readiness: 'not_ready',
                        },
                    ],
                })
            )

            const runHistory = (query: { limit?: number; cursor?: string }) =>
                Effect.runPromise(
                    live
                        .history(claims, query)
                        .pipe(
                            Effect.provideService(
                                HealthRuntimeAppRepository,
                                memory.repository
                            )
                        )
                )

            const first = await runHistory({ limit: 2 })
            expect(first).toMatchObject({
                state: 'not_ready',
                source: 'report',
                truncated: true,
            })
            expect(first.reports.map((report) => report.id)).toEqual([
                'rep_0003',
                'rep_0002',
            ])
            expect(first.latestReport?.id).toBe('rep_0003')
            expect(first.nextCursor).not.toBeNull()
            expect(first.latestProbe).toEqual({
                status: 'healthy',
                checkedAt: '2026-12-15T09:00:00.000Z',
                source: 'probe',
            })

            const second = await runHistory({
                limit: 2,
                cursor: first.nextCursor ?? undefined,
            })
            expect(second.reports.map((report) => report.id)).toEqual([
                'rep_0001',
            ])
            expect(second.truncated).toBe(false)
            expect(second.nextCursor).toBeNull()
        })

        it('isolates the caller own service, deployment, organization and environment', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const live = new HealthRuntimeAppService.live({ now: clock.now })
            await Effect.runPromise(
                live
                    .report(claims, reportInput())
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )
            )
            const own = await Effect.runPromise(
                live
                    .history(claims, { limit: 10 })
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )
            )
            expect(own.source).toBe('report')
            expect(own.reports).toHaveLength(1)

            const foreign = await Effect.runPromise(
                live
                    .history(otherClaims, { limit: 10 })
                    .pipe(
                        Effect.provideService(
                            HealthRuntimeAppRepository,
                            memory.repository
                        )
                    )
            )
            expect(foreign).toMatchObject({
                serviceId: 'svc_2',
                deploymentId: 'dep_2',
                environment: 'staging',
                state: 'unknown',
                source: 'none',
                latestReport: null,
                reports: [],
            })
        })

        it('rejects malformed cursors with INVALID_ARGUMENT before reading storage', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const listReports = vi.fn(() =>
                Promise.reject(new Error('should not be called'))
            )
            const live = new HealthRuntimeAppService.live({ now: clock.now })
            const failure = await failureOf(
                live
                    .history(claims, { limit: 10, cursor: 'bogus-cursor' })
                    .pipe(
                        Effect.provideService(HealthRuntimeAppRepository, {
                            ...memory.repository,
                            listReports,
                        })
                    )
            )
            expect(failure).toBeInstanceOf(RuntimeAppInvalidArgumentError)
            if (failure instanceof RuntimeAppInvalidArgumentError) {
                expect(failure.reason).toBe('invalid_cursor')
            }
            expect(listReports).not.toHaveBeenCalled()
        })

        it('maps listReports and probe failures to UNAVAILABLE', async () => {
            const clock = createClock()
            const memory = memoryRepository(clock)
            const live = new HealthRuntimeAppService.live({ now: clock.now })
            const listFailure = await failureOf(
                live.history(claims, { limit: 10 }).pipe(
                    Effect.provideService(HealthRuntimeAppRepository, {
                        ...memory.repository,
                        listReports: () => Promise.reject(new Error('db down')),
                    })
                )
            )
            expect(listFailure).toBeInstanceOf(RuntimeAppUnavailableError)

            const probeFailure = await failureOf(
                live.history(claims, { limit: 10 }).pipe(
                    Effect.provideService(HealthRuntimeAppRepository, {
                        ...memory.repository,
                        probe: () => Promise.reject(new Error('db down')),
                    })
                )
            )
            expect(probeFailure).toBeInstanceOf(RuntimeAppUnavailableError)
        })
    })
})
