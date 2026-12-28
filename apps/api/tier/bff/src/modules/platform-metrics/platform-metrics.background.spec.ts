import { Effect, Logger } from 'effect'
import { describe, expect, it } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { runWithServiceAuth } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'
import { ServiceClients } from '@deployer/shared/server'

import { PlatformMetricsClientsPort } from './domain/platform-metrics.clients.port'
import {
    boundedReason,
    isCredentialRefusal,
} from './domain/platform-metrics.read-outcome'
import { PlatformMetricsRepository } from './repositories/platform-metrics.repository'
import {
    BACKGROUND_CREDENTIAL_MISSING,
    BACKGROUND_CREDENTIAL_REFUSED,
    PlatformMetricsService,
    type PlatformMetricsServiceShape,
} from './services/platform-metrics/platform-metrics.service'

import type {
    RawDeploymentCounts,
    RawInventoryCounts,
    RawQueueCounts,
} from './domain/platform-metrics.model'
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

function emptyBackups() {
    return {
        backups: [],
        destination: {
            configured: false,
            misconfigured: false,
            healthy: null,
            bucket: null,
            prefix: null,
            reason: null,
        },
    }
}

/**
 * A registry that records every fan-out. `failure` makes every service leg
 * fail the way a service does without a valid session; when it is undefined
 * every leg succeeds with empty data.
 */
function clients(options: {
    readonly failure?: unknown
} = {}): { readonly port: unknown; readonly calls: ClientCall[] } {
    const calls: ClientCall[] = []
    const fail = () => Effect.fail(options.failure)
    const port = {
        bindEffect: (audience: string, contract: unknown) => {
            calls.push({ audience, contract })
            if (options.failure !== undefined) {
                return {
                    list: fail,
                    listServers: fail,
                    listNodes: fail,
                    listCertificates: fail,
                }
            }
            if (audience === 'runtime') {
                return { list: () => Effect.succeed(emptyBackups()) }
            }
            if (audience === 'identity') {
                return { list: () => Effect.succeed({ data: [] }) }
            }
            return {
                listServers: () => Effect.succeed({ items: [] }),
                listNodes: () => Effect.succeed([]),
                listCertificates: () => Effect.succeed({ certificates: [] }),
            }
        },
    }
    return { port, calls }
}

/**
 * A registry whose service legs can be switched between failing and
 * succeeding between ticks, to exercise the credential state machine.
 */
function switchableClients(): {
    readonly port: unknown
    readonly calls: ClientCall[]
    setFailure(failure: unknown): void
} {
    let failure: unknown
    const calls: ClientCall[] = []
    const fail = () => Effect.fail(failure)
    const maybeFail = <A>(value: () => A) => () =>
        failure === undefined ? Effect.succeed(value()) : fail()
    const port = {
        bindEffect: (audience: string, contract: unknown) => {
            calls.push({ audience, contract })
            return {
                list: maybeFail(() =>
                    audience === 'runtime' ? emptyBackups() : { data: [] }
                ),
                listServers: maybeFail(() => ({ items: [] })),
                listNodes: maybeFail(() => []),
                listCertificates: maybeFail(() => ({ certificates: [] })),
            }
        },
    }
    return {
        port,
        calls,
        setFailure(next: unknown) {
            failure = next
        },
    }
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
            // The fake repository answers the SLO read; these satisfy its signature.
            Effect.provideService(PlatformSecret, {
                get: () => Effect.succeed('platform-secret'),
                accepted: () => Effect.succeed([]),
            } as never),
            Effect.provideService(ServiceClients, {} as never)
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
            expect(warnings).toEqual([BACKGROUND_CREDENTIAL_MISSING])
        } finally {
            restoreBackgroundKey(previous)
        }
    })

    it('reads all five sources with a valid key and emits no credential warning', async () => {
        const previous = withoutBackgroundKey()
        process.env.OBSERVABILITY_BACKGROUND_API_KEY =
            'dk_valid_background_key_value'
        try {
            const service = new PlatformMetricsService.live()
            const { port, calls } = clients()
            const warnings: string[] = []
            const logger = warningLogger(warnings)

            const first = await Effect.runPromise(
                snapshot(service, port, logger)
            )
            const second = await Effect.runPromise(
                snapshot(service, port, logger)
            )

            expect(calls).toHaveLength(10)
            expect(new Set(calls.map((call) => call.audience))).toEqual(
                new Set(['fleet', 'runtime', 'identity'])
            )
            for (const result of [first, second]) {
                expect(result.notChecked).toEqual([])
                expect(result.denied).toEqual([])
                expect(result.fleet.registry).not.toBeNull()
                expect(result.fleet.engine).not.toBeNull()
                expect(result.backups).not.toBeNull()
                expect(result.certificates).not.toBeNull()
                expect(result.apiTokens).not.toBeNull()
            }
            expect(warnings).toEqual([])
        } finally {
            restoreBackgroundKey(previous)
        }
    })

    it('aggregates an invalid/refused key into one warning across ticks', async () => {
        const previous = withoutBackgroundKey()
        const invalidKey = 'dk_invalid_background_key_must_not_leak'
        process.env.OBSERVABILITY_BACKGROUND_API_KEY = invalidKey
        try {
            const failures: readonly (readonly [string, unknown])[] = [
                ['invalid key message', new Error('Invalid API key')],
                [
                    'ORPC UNAUTHORIZED',
                    Object.assign(new Error('Authentication required'), {
                        code: 'UNAUTHORIZED',
                        status: 401,
                    }),
                ],
                [
                    'nested data 403',
                    {
                        statusCode: 403,
                        data: { code: 'FORBIDDEN', status: 403 },
                        message: 'refused',
                    },
                ],
                ['nested cause', { cause: new Error('Invalid API key') }],
            ]
            for (const [label, failure] of failures) {
                const service = new PlatformMetricsService.live()
                const { port, calls } = clients({ failure })
                const warnings: string[] = []
                const logger = warningLogger(warnings)

                const first = await Effect.runPromise(
                    snapshot(service, port, logger)
                )
                const second = await Effect.runPromise(
                    snapshot(service, port, logger)
                )

                expect(calls, label).toHaveLength(10)
                expect(warnings, label).toHaveLength(1)
                const warning = warnings[0] ?? ''
                expect(warning, label).toContain(BACKGROUND_CREDENTIAL_REFUSED)
                expect(warning, label).toMatch(/invalid\/refused/u)
                expect(warning, label).toContain(
                    'scripts/provision-observability-key.ts'
                )
                expect(warning, label).toContain('nodes')
                expect(warning, label).toContain('apiTokens')
                expect(warning, label).not.toContain(invalidKey)
                for (const result of [first, second]) {
                    expect(result.notChecked, label).toEqual(
                        expect.arrayContaining([...SKIPPED_SOURCES])
                    )
                    expect(result.denied, label).toEqual([])
                    expect(result.fleet, label).toEqual({
                        registry: null,
                        engine: null,
                    })
                    expect(result.backups, label).toBeNull()
                    expect(result.certificates, label).toBeNull()
                    expect(result.apiTokens, label).toBeNull()
                }
            }
        } finally {
            restoreBackgroundKey(previous)
        }
    })

    it('resets on a valid tick and warns on a changed key', async () => {
        const previous = withoutBackgroundKey()
        process.env.OBSERVABILITY_BACKGROUND_API_KEY =
            'dk_first_invalid_background_key'
        try {
            const service = new PlatformMetricsService.live()
            const dynamic = switchableClients()
            const warnings: string[] = []
            const logger = warningLogger(warnings)

            dynamic.setFailure(new Error('Invalid API key'))
            await Effect.runPromise(snapshot(service, dynamic.port, logger))
            expect(warnings).toHaveLength(1)

            dynamic.setFailure(undefined)
            await Effect.runPromise(snapshot(service, dynamic.port, logger))
            expect(warnings).toHaveLength(1)

            dynamic.setFailure(new Error('Authentication required'))
            await Effect.runPromise(snapshot(service, dynamic.port, logger))
            expect(warnings).toHaveLength(2)

            process.env.OBSERVABILITY_BACKGROUND_API_KEY =
                'dk_second_invalid_background_key'
            await Effect.runPromise(snapshot(service, dynamic.port, logger))
            expect(warnings).toHaveLength(3)
            expect(warnings.join('\n')).not.toContain(
                'dk_first_invalid_background_key'
            )
            expect(warnings.join('\n')).not.toContain(
                'dk_second_invalid_background_key'
            )
        } finally {
            restoreBackgroundKey(previous)
        }
    })

    it('does not degrade a request-context snapshot', async () => {
        const previous = withoutBackgroundKey()
        try {
            const { port, calls } = clients({
                failure: new Error('Authentication required'),
            })
            const service = new PlatformMetricsService.live()
            const warnings: string[] = []
            const logger = warningLogger(warnings)
            const result = await runWithServiceAuth({}, () =>
                Effect.runPromise(snapshot(service, port, logger))
            )

            expect(calls.length).toBeGreaterThan(0)
            expect(result.notChecked).toEqual(
                expect.arrayContaining([...SKIPPED_SOURCES])
            )
            expect(
                warnings.some((warning) =>
                    warning.includes('OBSERVABILITY_BACKGROUND_API_KEY is not set')
                )
            ).toBe(false)
            // The five failed legs are summarized once, not logged per source.
            expect(warnings).toHaveLength(1)
        } finally {
            restoreBackgroundKey(previous)
        }
    })
})

describe('credential refusal classification', () => {
    it('recognises ORPCError/ApiError shapes and nested causes', () => {
        expect(isCredentialRefusal({ code: 'UNAUTHORIZED' })).toBe(true)
        expect(isCredentialRefusal({ status: 401 })).toBe(true)
        expect(isCredentialRefusal({ statusCode: 403 })).toBe(true)
        expect(isCredentialRefusal({ data: { code: 'FORBIDDEN' } })).toBe(true)
        expect(isCredentialRefusal({ data: { status: 401 } })).toBe(true)
        expect(isCredentialRefusal(new Error('Invalid API key'))).toBe(true)
        expect(
            isCredentialRefusal(new Error('Authentication required'))
        ).toBe(true)
        expect(
            isCredentialRefusal({
                cause: { cause: { statusCode: 403, message: 'nope' } },
            })
        ).toBe(true)
        expect(isCredentialRefusal(new Error('database is down'))).toBe(false)
        expect(isCredentialRefusal({ code: 'NOT_FOUND' })).toBe(false)
    })

    it('bounds failure reasons', () => {
        expect(boundedReason(new Error('x'.repeat(1_000))).length).toBeLessThanOrEqual(
            240
        )
    })
})
