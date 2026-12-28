import { Effect, Logger } from 'effect'
import { describe, expect, it } from 'vitest'

import type { PlatformOperationalSummary } from '@deployer/bff-contracts'
import { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import { runWithServiceAuth } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'
import { ServiceClients } from '@deployer/shared/server'

import { PlatformMetricsClientsPort } from '../../domain/platform-metrics.clients.port'
import { PlatformMetricsRepository } from '../../repositories/platform-metrics.repository'

import {
    PlatformMetricsService,
    type PlatformMetricsServiceShape,
} from './platform-metrics.service'

import type {
    RawApiKey,
    RawCertificate,
    RawDeploymentCounts,
    RawEngineNode,
    RawInventoryCounts,
    RawQueueCounts,
    RawRecentDeployment,
    RawRegistryServer,
} from '../../domain/platform-metrics.model'
import type { PlatformMetricsRepositoryShape } from '../../repositories/platform-metrics.repository'

const NOW = Date.parse('2030-06-01T12:00:00.000Z')
const DAY = 24 * 60 * 60 * 1000
const iso = (value: number) => new Date(value).toISOString()

const counts: RawDeploymentCounts = {
    byStatus: {
        pending: 0,
        awaiting_approval: 1,
        queued: 2,
        building: 3,
        deploying: 4,
        success: 5,
        failed: 6,
        cancelled: 7,
    },
    total: 28,
}
const queue: RawQueueCounts = { queued: 3, claimed: 2, running: 1, dead: 4 }
const inventory: RawInventoryCounts = { services: 5, projects: 2, groups: 3 }
const recent: RawRecentDeployment[] = [
    {
        id: 'dep-1',
        serviceId: 'svc-1',
        serviceName: 'api',
        status: 'failed',
        createdAt: iso(NOW - DAY),
        metadata: {
            securityScan: { status: 'blocked' },
        },
    },
    {
        id: 'dep-2',
        serviceId: 'svc-1',
        serviceName: 'api',
        status: 'failed',
        createdAt: iso(NOW - 2 * DAY),
        metadata: null,
    },
    {
        id: 'dep-3',
        serviceId: 'svc-1',
        serviceName: 'api',
        status: 'failed',
        createdAt: iso(NOW - 3 * DAY),
        metadata: null,
    },
]
const servers: RawRegistryServer[] = [
    { nodeId: 'n1', displayName: 'alpha', status: 'active' },
    { nodeId: 'n2', displayName: null, status: 'suspect' },
]
const engine: RawEngineNode[] = [
    {
        nodeId: 'n1',
        hostname: 'alpha',
        state: 'active',
        swarmRole: 'manager',
    },
    {
        nodeId: 'n2',
        hostname: 'beta',
        state: 'down',
        swarmRole: 'worker',
    },
]
const certificates: RawCertificate[] = [
    {
        host: 'app.example.com',
        status: 'expiring',
        notBefore: iso(NOW - 30 * DAY),
        notAfter: iso(NOW + 10 * DAY),
        lastCheckedAt: iso(NOW),
    },
]
const apiKeys: RawApiKey[] = [
    {
        name: 'ci',
        start: 'dk_abc',
        role: 'viewer',
        expiresAt: iso(NOW + 5 * DAY),
        createdAt: iso(NOW - DAY),
        enabled: true,
    },
]

const sloWindows = {
    oneHour: { samples: 60, good: 60, latencyGood: 60, p95Ms: 40 },
    sixHours: { samples: 360, good: 360, latencyGood: 360, p95Ms: 45 },
    day: { samples: 1_440, good: 1_440, latencyGood: 1_440, p95Ms: 50 },
    month: { samples: 43_200, good: 43_200, latencyGood: 43_200, p95Ms: 55 },
}
const serviceSlo = [
    {
        serviceId: 'svc-1',
        projectId: 'proj-1',
        serviceName: 'api',
        windows: sloWindows,
    },
]
const projectSlo = [
    {
        projectId: 'proj-1',
        projectName: 'platform',
        windows: {
            oneHour: { samples: 20, good: 20, latencyGood: 20, p95Ms: 20_000 },
            sixHours: {
                samples: 120,
                good: 120,
                latencyGood: 120,
                p95Ms: 22_000,
            },
            day: { samples: 480, good: 480, latencyGood: 480, p95Ms: 24_000 },
            month: {
                samples: 14_400,
                good: 14_400,
                latencyGood: 14_400,
                p95Ms: 25_000,
            },
        },
    },
]

const backupList = {
    backups: [
        {
            id: 'backup-1',
            createdAt: iso(NOW - DAY),
            sizeBytes: 1024,
            database: 'deployer',
            format: 'custom' as const,
            status: 'failed' as const,
            error: 'disk full',
            sha256: null,
            encryption: {
                status: 'unencrypted' as const,
                algorithm: null,
                version: null,
                keyVersion: null,
                kdfVersion: null,
            },
            lastDrill: null,
            source: 'local' as const,
            sourceDestination: null,
            remote: {
                status: 'not-configured' as const,
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: null,
            },
            secondary: {
                status: 'not-configured' as const,
                destination: null,
                objectKey: null,
                uploadedAt: null,
                sizeBytes: null,
                etag: null,
                error: null,
            },
        },
    ],
    retentionKeep: 7,
    destination: {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    },
    secondaryDestination: {
        configured: false,
        misconfigured: false,
        healthy: null,
        endpoint: null,
        bucket: null,
        prefix: null,
        reason: null,
    },
    copyCounts: {
        total: 1,
        local: 1,
        primary: 0,
        secondary: 0,
        localOnly: 1,
        primaryOnly: 0,
        secondaryOnly: 0,
        bothRemote: 0,
        remoteOnly: 0,
    },
    encryption: {
        configured: false,
        misconfigured: false,
        algorithm: null,
        reason: null,
    },
}

function repository(
    overrides: Partial<PlatformMetricsRepositoryShape> = {}
): PlatformMetricsRepositoryShape {
    return {
        deploymentsByStatus: () => Effect.succeed(counts),
        recentDeployments: () => Effect.succeed(recent),
        queueCounts: () => Effect.succeed(queue),
        inventoryCounts: () => Effect.succeed(inventory),
        serviceProbeSlo: () => Effect.succeed(serviceSlo),
        projectDeploymentSlo: () => Effect.succeed(projectSlo),
        ...overrides,
    }
}

function clients(input: {
    readonly servers?: unknown
    readonly engine?: unknown
    readonly backups?: unknown
    readonly certificates?: unknown
    readonly keys?: unknown
}) {
    const bindEffect = (service: string) => {
        if (service === 'runtime') {
            return {
                list: () =>
                    input.backups === undefined
                        ? Effect.succeed(backupList)
                        : Effect.fail(input.backups),
            }
        }
        if (service === 'identity') {
            return {
                list: () =>
                    input.keys === undefined
                        ? Effect.succeed({ data: apiKeys })
                        : Effect.fail(input.keys),
            }
        }
        return {
            listServers: () =>
                input.servers === undefined
                    ? Effect.succeed({ items: servers })
                    : Effect.fail(input.servers),
            listNodes: () =>
                input.engine === undefined
                    ? Effect.succeed(engine)
                    : Effect.fail(input.engine),
            listCertificates: () =>
                input.certificates === undefined
                    ? Effect.succeed({ certificates })
                    : Effect.fail(input.certificates),
        }
    }
    return { bindEffect } as never
}

function warningLogger(warnings: string[]): Logger.Logger<unknown, undefined> {
    return Logger.make<unknown, undefined>(({ logLevel, message }) => {
        if (logLevel !== 'Warn') return
        const parts = Array.isArray(message) ? message : [message]
        warnings.push(parts.map(String).join(' '))
    })
}

async function run(
    repo: PlatformMetricsRepositoryShape,
    client: unknown,
    logger?: Logger.Logger<unknown, void>,
    service: PlatformMetricsServiceShape = new PlatformMetricsService.live()
): Promise<PlatformOperationalSummary> {
    // A dashboard/metrics snapshot is a REQUEST, not a background fiber: the
    // empty ALS store would make the background-key gate skip every client
    // family, which is the behaviour the background spec covers instead.
    const effect = service.snapshot(NOW).pipe(
        Effect.provideService(PlatformMetricsRepository, repo),
        Effect.provideService(PlatformMetricsClientsPort, client as never),
        // The SLO read is health's answer; the fake repository above already
        // supplies it, so these only satisfy the requirement the signature carries.
        Effect.provideService(PlatformSecret, {
            get: () => Effect.succeed('platform-secret'),
            accepted: () => Effect.succeed([]),
        } as never),
        Effect.provideService(ServiceClients, {
            systemActorEffectFor: () => ({}),
        } as never)
    )
    const withLogger =
        logger === undefined
            ? effect
            : effect.pipe(Effect.provide(Logger.layer([logger])))
    return runWithServiceAuth({}, () => Effect.runPromise(withLogger))
}

describe('the platform metrics composer', () => {
    it('composes every block and derives the alerts from the same snapshot', async () => {
        const result = await run(repository(), clients({}))

        expect(result.deployments).toEqual(counts)
        expect(result.queue).toEqual({ ready: 3, running: 3, dead: 4 })
        expect(result.inventory).toEqual(inventory)
        expect(result.fleet).toEqual({
            registry: { active: 1, suspect: 1, draining: 0, revoked: 0 },
            engine: { active: 1, down: 1, managers: 1, workers: 1 },
        })
        expect(result.backups?.latest).toMatchObject({
            id: 'backup-1',
            status: 'failed',
        })
        expect(result.certificates).toMatchObject({
            expiring: 1,
            expiringSoon: 1,
        })
        expect(result.apiTokens).toEqual({
            scope: 'caller',
            total: 1,
            expiringSoon: 1,
            expired: 0,
        })
        expect(result.alerts.map((alert) => alert.code)).toEqual(
            expect.arrayContaining([
                'node-down',
                'deployment-failure-streak',
                'backup-failed',
                'backup-overdue',
                'certificate-expiring',
                'api-token-expiring',
                'scanner-gate-blocked',
            ])
        )
        expect(result.notChecked).toEqual([])
        expect(result.denied).toEqual([])
        expect(result.slo?.objectives).toHaveLength(4)
        expect(result.slo?.exhausted).toBe(0)
    })

    it('leaves a failed family null and names it, never zero', async () => {
        const failure = new StorageFailure({ cause: 'database is down' })
        const result = await run(
            repository({
                deploymentsByStatus: () => Effect.fail(failure),
                recentDeployments: () => Effect.fail(failure),
                queueCounts: () => Effect.fail(failure),
                inventoryCounts: () => Effect.fail(failure),
                serviceProbeSlo: () => Effect.fail(failure),
                projectDeploymentSlo: () => Effect.fail(failure),
            }),
            clients({
                servers: failure,
                engine: failure,
                backups: failure,
                certificates: failure,
                keys: { code: 'FORBIDDEN', status: 403 },
            })
        )

        expect(result.deployments).toBeNull()
        expect(result.queue).toBeNull()
        expect(result.inventory).toBeNull()
        expect(result.fleet).toEqual({ registry: null, engine: null })
        expect(result.backups).toBeNull()
        expect(result.certificates).toBeNull()
        expect(result.apiTokens).toBeNull()
        expect(result.slo).toBeNull()
        expect(result.alerts).toEqual([])
        expect(result.notChecked).toEqual(
            expect.arrayContaining([
                'deployments',
                'deploymentAlerts',
                'queue',
                'inventory',
                'nodes',
                'engine',
                'backups',
                'certificates',
            ])
        )
        expect(result.denied).toEqual(['apiTokens'])
    })

    it('separates a refusal from an outage', async () => {
        const forbidden = { code: 'FORBIDDEN', status: 403 }
        const result = await run(
            repository(),
            clients({ keys: forbidden, backups: forbidden })
        )

        expect(result.denied).toEqual(
            expect.arrayContaining(['apiTokens', 'backups'])
        )
        expect(result.notChecked).not.toContain('apiTokens')
        expect(result.notChecked).not.toContain('backups')
    })

    it('aggregates source failures into one warning across ticks', async () => {
        const failure = new StorageFailure({ cause: 'database is down' })
        const repo = repository({
            deploymentsByStatus: () => Effect.fail(failure),
            recentDeployments: () => Effect.fail(failure),
            queueCounts: () => Effect.fail(failure),
            inventoryCounts: () => Effect.fail(failure),
            serviceProbeSlo: () => Effect.fail(failure),
            projectDeploymentSlo: () => Effect.fail(failure),
        })
        const service = new PlatformMetricsService.live()
        const warnings: string[] = []
        const logger = warningLogger(warnings)

        await run(repo, clients({}), logger, service)
        await run(repo, clients({}), logger, service)

        expect(warnings).toHaveLength(1)
        expect(warnings[0]).toContain('deployments')
        expect(warnings[0]).toContain('slo')
        expect(warnings[0]).toContain(
            'scripts/provision-observability-key.ts'
        )
    })
})
