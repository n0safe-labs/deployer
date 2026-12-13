import { Effect, Logger } from 'effect'
import { describe, expect, it } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { runWithServiceAuth } from '@/clients/service-auth-context'

import { PlatformMetricsClientsPort } from './platform-metrics/platform-metrics.clients.port'
import { PlatformMetricsRepository } from './repositories/platform-metrics.repository'
import {
    BACKGROUND_CREDENTIAL_MISSING,
    PlatformMetricsService,
    type PlatformMetricsServiceShape,
} from './services/platform-metrics/platform-metrics.service'

import type {
    RawDeploymentCounts,
    RawInventoryCounts,
    RawQueueCounts,
} from './platform-metrics/platform-metrics.model'
import type { PlatformMetricsRepositoryShape } from './repositories/platform-metrics.repository'

const NOW = Date.parse('2030-06-01T12:00:00.000Z')

const SKIPPED_SOURCES = [
    'nodes',
    'engine',
    'backups',
    'certificates',
    'apiTokens',
] as const

const counts: RawDeploymentCounts = {
    byStatus: {
        pending: 0,
        awaiting_approval: 0,
        queued: 0,
        building: 0,
        deploying: 0,
        success: 1,
        failed: 0,
        cancelled: 0,
    },
    total: 1,
}
const queue: RawQueueCounts = { queued: 1, claimed: 0, running: 0, dead: 0 }
const inventory: RawInventoryCounts = { services: 1, projects: 1, groups: 0 }

function repository(): PlatformMetricsRepositoryShape {
    return {
        deploymentsByStatus: () => Effect.succeed(counts),
        recentDeployments: () => Effect.succeed([]),
        queueCounts: () => Effect.succeed(queue),
        inventoryCounts: () => Effect.succeed(inventory),
        serviceProbeSlo: () => Effect.succeed([]),
        projectDeploymentSlo: () => Effect.succeed([]),
    }
}

type ClientCall = {
    readonly audience: string
    readonly contract: unknown
}

/**
 * A registry that records every fan-out and fails it the way a service does
 * without a session. The assertions use the calls to prove a degraded snapshot
 * never even asked for a client.
 */
function clients(): { readonly port: unknown; readonly calls: ClientCall[] } {
    const calls: ClientCall[] = []
    const failure = new Error('Authentication required')
    const failingClient = {
        list: () => Effect.fail(failure),
        listServers: () => Effect.fail(failure),
        listNodes: () => Effect.fail(failure),
        listCertificates: () => Effect.fail(failure),
    }
    const port = {
        effectFor: (audience: string, contract: unknown) => {
            calls.push({ audience, contract })
            return failingClient
        },
    }
    return { port, calls }
}

function snapshot(
    service: PlatformMetricsServiceShape,
    client: unknown,
    logger?: Logger.Logger<unknown, void>
): Effect.Effect<PlatformOperationalSummary> {
    const effect = service
        .snapshot(NOW)
        .pipe(
            Effect.provideService(PlatformMetricsRepository, repository()),
            Effect.provideService(PlatformMetricsClientsPort, client as never),
            Effect.provideService(DatabasePort, {} as never)
        )
    return logger === undefined
        ? effect
        : effect.pipe(Effect.provide(Logger.layer([logger])))
}

function warningLogger(warnings: string[]): Logger.Logger<unknown, undefined> {
    return Logger.make<unknown, undefined>(({ logLevel, message }) => {
        if (logLevel !== 'Warn') return
        const parts = Array.isArray(message) ? message : [message]
        warnings.push(parts.map(String).join(' '))
    })
}

function withoutBackgroundKey(): string | undefined {
    const previous = process.env.OBSERVABILITY_BACKGROUND_API_KEY
    delete process.env.OBSERVABILITY_BACKGROUND_API_KEY
    return previous
}

function restoreBackgroundKey(previous: string | undefined): void {
    if (previous === undefined) {
        delete process.env.OBSERVABILITY_BACKGROUND_API_KEY
        return
    }
    process.env.OBSERVABILITY_BACKGROUND_API_KEY = previous
}

describe('platform metrics background credential', () => {
    it('skips the five service legs and warns once across ticks', async () => {
        const previous = withoutBackgroundKey()
        try {
            const service = new PlatformMetricsService.live()
            const { port, calls } = clients()
            const warnings: string[] = []
            const logger = warningLogger(warnings)

            const first = await Effect.runPromise(
                snapshot(service, port, logger)
            )
            // A second tick proves the warning is one-time, not one per snapshot.
            const second = await Effect.runPromise(
                snapshot(service, port, logger)
            )

            expect(calls).toEqual([])
            for (const result of [first, second]) {
                expect(result.notChecked).toEqual(
                    expect.arrayContaining([...SKIPPED_SOURCES])
                )
                expect(result.denied).toEqual([])
                expect(result.deployments).toEqual(counts)
                expect(result.queue).toEqual({
                    ready: 1,
                    running: 0,
                    dead: 0,
                })
                expect(result.inventory).toEqual(inventory)
                expect(result.slo).not.toBeNull()
                expect(result.fleet).toEqual({
                    registry: null,
                    engine: null,
                })
                expect(result.backups).toBeNull()
                expect(result.certificates).toBeNull()
                expect(result.apiTokens).toBeNull()
            }
            expect(
                warnings.filter(
                    (warning) => warning === BACKGROUND_CREDENTIAL_MISSING
                )
            ).toHaveLength(1)
        } finally {
            restoreBackgroundKey(previous)
        }
    })

    it('fans out normally when the environment carries the key', async () => {
        const previous = withoutBackgroundKey()
        process.env.OBSERVABILITY_BACKGROUND_API_KEY = 'dk_test_background'
        try {
            const { port, calls } = clients()
            const result = await Effect.runPromise(
                snapshot(new PlatformMetricsService.live(), port)
            )

            const audiences = calls.map((call) => call.audience)
            expect(audiences).toContain('fleet')
            expect(audiences).toContain('runtime')
            expect(audiences).toContain('identity')
            expect(result.notChecked).toEqual(
                expect.arrayContaining([...SKIPPED_SOURCES])
            )
        } finally {
            restoreBackgroundKey(previous)
        }
    })

    it('does not degrade a request-context snapshot', async () => {
        const previous = withoutBackgroundKey()
        try {
            const { port, calls } = clients()
            const service = new PlatformMetricsService.live()
            const result = await runWithServiceAuth({}, () =>
                Effect.runPromise(snapshot(service, port))
            )

            expect(calls.length).toBeGreaterThan(0)
            expect(result.notChecked).toEqual(
                expect.arrayContaining([...SKIPPED_SOURCES])
            )
        } finally {
            restoreBackgroundKey(previous)
        }
    })
})
