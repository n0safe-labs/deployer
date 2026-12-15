import { Cause, Effect, Exit } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { EffectHost, type EffectHostShape } from '@deployer/nest-effect'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { PlatformRoutesSource } from '@deployer/shared/core/modules/platform-ingress/services/platform-routes-source/platform-routes-source.service'

import {
    StatusCheckRepository,
    type StatusCheckRepositoryShape,
} from '../../repositories/status-check.repository'
import {
    StatusCheckServiceNotFoundError,
    StatusCheckTargetMissingError,
} from '../../status-checks.errors'
import { STATUS_CHECK_RETENTION_MS } from '../../status-checks.model'
import {
    StatusCheckProbe,
    type StatusCheckProbeResult,
    type StatusCheckProbeShape,
} from '../status-check-probe/status-check-probe.service'
import {
    StatusCheckTargets,
    type StatusCheckTargetResolution,
    type StatusCheckTargetsShape,
} from '../status-check-targets.service'

import { StatusChecksService } from './status-checks.service'

import type {
    StatusCheckConfigRow,
    StatusCheckSampleInsert,
    StatusCheckSampleRow,
} from '../../status-checks.tables'

const NOW = new Date('2026-12-08T12:00:00.000Z')
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'
const OTHER_ID = '22222222-2222-4222-8222-222222222222'

function config(serviceId: string, enabled: boolean): StatusCheckConfigRow {
    return {
        id: `${serviceId}-config`,
        serviceId,
        enabled,
        createdAt: NOW,
        updatedAt: NOW,
    }
}

function sample(
    over: Partial<StatusCheckSampleRow> = {}
): StatusCheckSampleRow {
    return {
        id: 'sample-1',
        serviceId: SERVICE_ID,
        observedAt: NOW,
        outcome: 'up',
        latencyMs: 40,
        statusCode: 200,
        error: null,
        certIssuer: 'Example CA',
        certExpiresAt: new Date('2027-06-01T00:00:00.000Z'),
        createdAt: NOW,
        ...over,
    }
}

const TARGET = {
    serviceId: SERVICE_ID,
    host: 'app.example.com',
    path: null,
    url: 'https://app.example.com/',
}

function repository(
    overrides: Partial<StatusCheckRepositoryShape> = {}
): StatusCheckRepositoryShape {
    return {
        listConfigs: () => Effect.succeed([config(SERVICE_ID, true)]),
        listServices: () =>
            Effect.succeed([{ id: SERVICE_ID, name: 'Web', isActive: true }]),
        findService: (serviceId) =>
            Effect.succeed(
                serviceId === SERVICE_ID
                    ? { id: SERVICE_ID, name: 'Web', isActive: true }
                    : null
            ),
        setEnabled: (serviceId, enabled, now) =>
            Effect.succeed({ ...config(serviceId, enabled), updatedAt: now }),
        insertSample: () => Effect.succeed(sample()),
        latestSamples: () => Effect.succeed(new Map([[SERVICE_ID, sample()]])),
        uptimeCounts: () =>
            Effect.succeed(
                new Map([
                    [
                        SERVICE_ID,
                        {
                            day: { up: 23, total: 24 },
                            week: { up: 166, total: 168 },
                            month: { up: 718, total: 720 },
                        },
                    ],
                ])
            ),
        prune: () => Effect.succeed(0),
        ...overrides,
    }
}

const AVAILABLE: StatusCheckTargetResolution = {
    targets: new Map([[SERVICE_ID, TARGET]]),
    unavailable: false,
    reason: null,
}

function targets(
    resolution: StatusCheckTargetResolution = AVAILABLE
): StatusCheckTargetsShape {
    return { resolve: () => Effect.succeed(resolution) }
}

const UP: StatusCheckProbeResult = {
    outcome: 'up',
    latencyMs: 40,
    statusCode: 200,
    error: null,
    certificate: {
        issuer: 'Example CA',
        notAfter: new Date('2027-06-01T00:00:00.000Z'),
    },
}

function probe(result: StatusCheckProbeResult = UP): StatusCheckProbeShape {
    return { probe: () => Effect.succeed(result) }
}

/** A host that records the forked program instead of running it. */
function fakeHost() {
    const forks: {
        readonly label: string
        readonly effect: Effect.Effect<void, unknown, unknown>
    }[] = []
    const stop = vi.fn(() => Promise.resolve())
    const host = {
        fork: vi.fn((label: string, effect: Effect.Effect<void>) => {
            forks.push({ label, effect })
            return stop
        }),
    } as unknown as EffectHostShape
    return { host, forks, stop }
}

interface Fakes {
    readonly repository: StatusCheckRepositoryShape
    readonly targets?: StatusCheckTargetsShape
    readonly probe?: StatusCheckProbeShape
}

function withFakes<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    fakes: Fakes
): Effect.Effect<A, E> {
    return effect.pipe(
        Effect.provideService(StatusCheckRepository, fakes.repository),
        Effect.provideService(StatusCheckTargets, fakes.targets ?? targets()),
        Effect.provideService(StatusCheckProbe, fakes.probe ?? probe()),
        Effect.provideService(DatabasePort, { db: {} as never }),
        Effect.provideService(PlatformRoutesSource, {} as never)
    ) as Effect.Effect<A, E>
}

function run<A, E, R>(
    effect: Effect.Effect<A, E, R>,
    fakes: Fakes
): Promise<A> {
    return Effect.runPromise(withFakes(effect, fakes))
}

describe('StatusChecksService.list', () => {
    it('maps uptime windows, certificate facts and operator reasons', async () => {
        const service = new StatusChecksService.live(() => NOW)
        const view = await run(service.list([SERVICE_ID]), {
            repository: repository(),
        })
        expect(view.services).toHaveLength(1)
        const row = view.services[0]
        expect(row).toMatchObject({
            serviceId: SERVICE_ID,
            serviceName: 'Web',
            serviceActive: true,
            enabled: true,
            state: 'operational',
            availability: 'available',
            target: TARGET,
        })
        expect(row?.uptime.day).toEqual({
            percentage: 95.83,
            samples: 24,
            state: 'known',
        })
        expect(row?.uptime.week.percentage).toBe(98.81)
        expect(row?.certificate).toMatchObject({
            state: 'valid',
            issuer: 'Example CA',
            expiresAt: '2027-06-01T00:00:00.000Z',
        })
        expect(row?.reasons).toEqual([])
        // The newest evidence (sample/config) is the timestamp, not the read clock.
        expect(view.generatedAt).toBe(NOW.toISOString())
    })

    it('reads every requested service in one bulk call and carries its active flag', async () => {
        const listServices = vi.fn(() =>
            Effect.succeed([
                { id: SERVICE_ID, name: 'Web', isActive: true },
                { id: OTHER_ID, name: 'Api', isActive: false },
            ])
        )
        const service = new StatusChecksService.live(() => NOW)
        const view = await run(service.list([SERVICE_ID, OTHER_ID]), {
            repository: repository({ listServices }),
        })

        expect(listServices).toHaveBeenCalledTimes(1)
        expect(listServices).toHaveBeenCalledWith([SERVICE_ID, OTHER_ID])
        expect(
            view.services.map((row) => [row.serviceId, row.serviceActive])
        ).toEqual([
            [OTHER_ID, false],
            [SERVICE_ID, true],
        ])
    })

    it('does not turn an unreadable route source into an all-clear', async () => {
        const service = new StatusChecksService.live(() => NOW)
        const view = await run(service.list([SERVICE_ID]), {
            repository: repository({
                latestSamples: () => Effect.succeed(new Map()),
                uptimeCounts: () => Effect.succeed(new Map()),
            }),
            targets: targets({
                targets: new Map(),
                unavailable: true,
                reason: 'The published routes could not be read.',
            }),
        })
        const row = view.services[0]
        expect(row?.state).toBe('not-checked')
        expect(row?.availability).toBe('unknown')
        expect(row?.reasons).toContain(
            'The published routes could not be read.'
        )
        expect(row?.uptime.day.state).toBe('unknown')
        expect(row?.uptime.day.percentage).toBeNull()
    })

    it('publicView carries no host, error, issuer or service name', async () => {
        const service = new StatusChecksService.live(() => NOW)
        const view = await run(service.publicView([SERVICE_ID]), {
            repository: repository({
                latestSamples: () =>
                    Effect.succeed(
                        new Map([
                            [
                                SERVICE_ID,
                                sample({
                                    outcome: 'down',
                                    statusCode: 503,
                                    error: 'Connection refused at 10.0.0.5',
                                }),
                            ],
                        ])
                    ),
            }),
        })
        expect(view.services[0]).toMatchObject({
            serviceId: SERVICE_ID,
            state: 'degraded',
            certificate: {
                state: 'valid',
                expiresAt: '2027-06-01T00:00:00.000Z',
            },
        })
        const payload = JSON.stringify(view)
        for (const secret of [
            'app.example.com',
            'Connection refused',
            'Example CA',
            'serviceActive',
            'Web',
        ]) {
            expect(payload).not.toContain(secret)
        }
    })

    it('keeps a disabled switch row and explains it', async () => {
        const service = new StatusChecksService.live(() => NOW)
        const view = await run(service.list([SERVICE_ID]), {
            repository: repository({
                listConfigs: () => Effect.succeed([config(SERVICE_ID, false)]),
            }),
        })
        expect(view.services[0]?.state).toBe('not-checked')
        expect(view.services[0]?.reasons[0]).toMatch(/off/)
    })
})

describe('StatusChecksService.setEnabled', () => {
    it('refuses to enable a service with no published route', async () => {
        const setEnabled = vi.fn()
        const service = new StatusChecksService.live(() => NOW)
        const exit = await Effect.runPromise(
            Effect.exit(
                withFakes(service.setEnabled(SERVICE_ID, true), {
                    repository: repository({ setEnabled }),
                    targets: targets({
                        targets: new Map(),
                        unavailable: false,
                        reason: null,
                    }),
                })
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBeInstanceOf(
                StatusCheckTargetMissingError
            )
        }
        expect(setEnabled).not.toHaveBeenCalled()
    })

    it('stores the switch once when the service exists and a route resolves', async () => {
        const service = new StatusChecksService.live(() => NOW)
        const setEnabled = vi.fn(
            (serviceId: string, enabled: boolean, now: Date) =>
                Effect.succeed({
                    ...config(serviceId, enabled),
                    updatedAt: now,
                })
        )
        const row = await run(service.setEnabled(SERVICE_ID, true), {
            repository: repository({ setEnabled }),
        })
        expect(row.enabled).toBe(true)
        expect(setEnabled).toHaveBeenCalledTimes(1)
        expect(setEnabled).toHaveBeenCalledWith(SERVICE_ID, true, NOW)
    })

    it('reports a missing service instead of writing a row', async () => {
        const service = new StatusChecksService.live(() => NOW)
        const exit = await Effect.runPromise(
            Effect.exit(
                withFakes(service.setEnabled(OTHER_ID, true), {
                    repository: repository(),
                })
            )
        )
        expect(Exit.isFailure(exit)).toBe(true)
        if (Exit.isFailure(exit)) {
            expect(Cause.squash(exit.cause)).toBeInstanceOf(
                StatusCheckServiceNotFoundError
            )
        }
    })
})

describe('StatusChecksService.refresh', () => {
    it('accepts the sweep without waiting for it, and returns a stable token', async () => {
        const insertSample = vi.fn((value: StatusCheckSampleInsert) =>
            Effect.succeed(sample(value))
        )
        const { host, forks } = fakeHost()
        const service = new StatusChecksService.live(() => NOW)
        const result = await Effect.runPromise(
            withFakes(service.refresh([SERVICE_ID]), {
                repository: repository({ insertSample }),
            }).pipe(Effect.provideService(EffectHost, host))
        )

        expect(result).toEqual({
            accepted: true,
            running: true,
            startedAt: NOW.toISOString(),
        })
        expect(forks).toHaveLength(1)
        expect(insertSample).not.toHaveBeenCalled()

        // The forked fiber is the sweep. Running it (what the host does) stores the
        // sample; the request never did.
        await Effect.runPromise(
            withFakes(forks[0]!.effect, {
                repository: repository({ insertSample }),
            })
        )
        expect(insertSample).toHaveBeenCalledTimes(1)
    })

    it('does not start a second sweep while one is already running', async () => {
        const insertSample = vi.fn((value: StatusCheckSampleInsert) =>
            Effect.succeed(sample(value))
        )
        const { host, forks } = fakeHost()
        const service = new StatusChecksService.live(() => NOW)
        const fakes = { repository: repository({ insertSample }) }

        const first = await Effect.runPromise(
            withFakes(service.refresh([SERVICE_ID]), fakes).pipe(
                Effect.provideService(EffectHost, host)
            )
        )
        const second = await Effect.runPromise(
            withFakes(service.refresh([SERVICE_ID]), fakes).pipe(
                Effect.provideService(EffectHost, host)
            )
        )

        expect(first.accepted).toBe(true)
        expect(second).toEqual({
            accepted: false,
            running: true,
            startedAt: NOW.toISOString(),
        })
        expect(forks).toHaveLength(1)
    })
})

describe('StatusChecksService.runOnce', () => {
    it('probes each enabled service once, skips disabled rows and prunes 30 days', async () => {
        const insertSample = vi.fn((value: StatusCheckSampleInsert) =>
            Effect.succeed(sample(value))
        )
        const prune = vi.fn((before: Date) =>
            Effect.succeed(
                before.toISOString() ===
                    new Date(
                        NOW.getTime() - STATUS_CHECK_RETENTION_MS
                    ).toISOString()
                    ? 1
                    : 0
            )
        )
        const probeSpy = vi.fn(() =>
            Effect.succeed({
                outcome: 'down' as const,
                latencyMs: 80,
                statusCode: 503,
                error: 'HTTP 503',
                certificate: { issuer: null, notAfter: null },
            })
        )
        const service = new StatusChecksService.live(() => NOW)
        await run(service.runOnce(), {
            repository: repository({
                listConfigs: () =>
                    Effect.succeed([
                        config(SERVICE_ID, true),
                        config(SERVICE_ID, true),
                        config(OTHER_ID, false),
                    ]),
                insertSample,
                prune,
            }),
            probe: { probe: probeSpy },
        })
        expect(probeSpy).toHaveBeenCalledTimes(1)
        expect(probeSpy).toHaveBeenCalledWith(TARGET)
        expect(insertSample).toHaveBeenCalledTimes(1)
        expect(insertSample.mock.calls[0]?.[0]).toMatchObject({
            serviceId: SERVICE_ID,
            outcome: 'down',
            statusCode: 503,
            error: 'HTTP 503',
        })
        expect(prune).toHaveBeenCalledWith(
            new Date(NOW.getTime() - STATUS_CHECK_RETENTION_MS)
        )
    })

    it('does not probe a service the operator disabled', async () => {
        const probeSpy = vi.fn()
        const service = new StatusChecksService.live(() => NOW)
        await run(service.runOnce(), {
            repository: repository({
                listConfigs: () => Effect.succeed([config(SERVICE_ID, false)]),
            }),
            probe: { probe: probeSpy },
        })
        expect(probeSpy).not.toHaveBeenCalled()
    })

    it('probes the platform-resolved target, never a caller URL', async () => {
        const probeSpy = vi.fn(() => Effect.succeed(UP))
        const service = new StatusChecksService.live(() => NOW)
        await run(service.runOnce([SERVICE_ID]), {
            repository: repository(),
            probe: { probe: probeSpy },
        })
        expect(probeSpy).toHaveBeenCalledWith(TARGET)
    })
})
