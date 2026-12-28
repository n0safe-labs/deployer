import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { ServiceHealthView } from '@deployer/bff-contracts'
import { StorageFailure } from '@deployer/shared/core/modules/database/storage'

import { ScreenReadService } from '../../../shared/screen-read/services/screen-read.service'
import { ServiceHealthHistoryRepository } from '../repositories/service-health-history.repository'
import { ServiceHealthClientsPort } from '../service-health.clients.port'

import { ServiceHealthService } from './service-health.service'

import type { ScreenReadServiceShape } from '../../../shared/screen-read/services/screen-read.service'
import type { ServiceHealthHistorySnapshot } from '../service-health-history.model'

const SERVICE_ID = 'ea51d504-a0c0-46a7-a855-3a96ce52b854'
const CONTAINER_ID = 'container-1'
const DEPLOYMENT_ID = 'd10a628f-afad-4c8b-b77d-0d5ba4534430'

const SERVICE = {
    id: SERVICE_ID,
    healthCheckPath: '/health',
    healthCheckMethod: 'GET' as const,
    healthCheckScheme: 'https' as const,
    healthCheckHost: 'api.example.com',
    healthCheckPort: 443,
    healthCheckInterval: 30,
    healthCheckTimeout: 5,
    healthCheckRetries: 2,
    healthCheckStartPeriod: 10,
    healthCheckExpectedStatus: 200,
    healthCheckExpectedText: 'ok',
    healthCheckCommand: null,
    processes: [],
    portMappings: [],
    port: 3000,
    replicas: 1,
}

const CONTAINER = {
    id: CONTAINER_ID,
    name: 'api-1',
    status: 'running' as const,
    health: 'healthy' as const,
    restartCount: 0,
    startedAt: '2026-12-08T10:00:00.000Z',
    ports: [],
}

const DEPLOYMENT = {
    id: DEPLOYMENT_ID,
    status: 'success' as const,
    environment: 'production',
    createdAt: '2026-12-08T09:00:00.000Z',
    deployCompletedAt: '2026-12-08T09:05:00.000Z',
    errorMessage: null,
    healthCheckUrl: 'https://api.example.com/health',
}

const UPTIME_UNKNOWN = {
    percentage: null,
    samples: 0,
    state: 'unknown' as const,
}

function snapshot(
    overrides: Partial<ServiceHealthHistorySnapshot> = {}
): ServiceHealthHistorySnapshot {
    return {
        history: {
            windowSeconds: 86_400,
            points: [
                {
                    at: '2026-12-08T10:00:00.000Z',
                    status: 'unhealthy',
                    latencyMs: 900,
                    httpStatus: 503,
                },
                {
                    at: '2026-12-08T11:00:00.000Z',
                    status: 'healthy',
                    latencyMs: 12,
                    httpStatus: 200,
                },
            ],
            truncated: false,
        },
        uptime: {
            day: { percentage: 66.7, samples: 3, state: 'known' },
            week: { percentage: 96.5, samples: 40, state: 'known' },
            month: UPTIME_UNKNOWN,
        },
        lastProbe: {
            observedAt: '2026-12-08T11:00:00.000Z',
            status: 'healthy',
            latencyMs: 12,
            httpStatus: 200,
            message: 'ok',
        },
        alerting: {
            enabled: true,
            webhookConfigured: true,
            emailConfigured: false,
            lastFailureAt: '2026-12-08T10:00:00.000Z',
            lastRecoveryAt: '2026-12-08T11:00:00.000Z',
        },
        environments: [],
        ...overrides,
    }
}

function emptySnapshot(): ServiceHealthHistorySnapshot {
    return {
        history: {
            windowSeconds: 86_400,
            points: [],
            truncated: false,
        },
        uptime: {
            day: UPTIME_UNKNOWN,
            week: UPTIME_UNKNOWN,
            month: UPTIME_UNKNOWN,
        },
        lastProbe: null,
        alerting: null,
        environments: [],
    }
}

function failure(): Effect.Effect<never, StorageFailure> {
    return Effect.fail(new StorageFailure({ cause: new Error('store down') }))
}

type HarnessOptions = {
    readonly containers?: () => Effect.Effect<
        { data: readonly unknown[] },
        unknown
    >
    readonly deployments?: () => Effect.Effect<
        { data: readonly unknown[] },
        unknown
    >
    readonly history?: () => Effect.Effect<
        ServiceHealthHistorySnapshot,
        StorageFailure
    >
}

function makeService(options: HarnessOptions = {}) {
    const listContainers = vi.fn(
        options.containers ?? (() => Effect.succeed({ data: [CONTAINER] }))
    )
    const listDeployments = vi.fn(
        options.deployments ?? (() => Effect.succeed({ data: [DEPLOYMENT] }))
    )
    const readHistory = vi.fn(
        options.history ?? (() => Effect.succeed(snapshot()))
    )

    const bindEffect = vi.fn(() => ({
        containers: { list: listContainers },
    }))
    const reads = {
        findService: vi.fn(() => Effect.succeed(SERVICE)),
        listDeployments,
    } as unknown as ScreenReadServiceShape

    const service = new ServiceHealthService.live()
    const run = () =>
        Effect.runPromise(
            service.health(SERVICE_ID).pipe(
                Effect.provideService(ServiceHealthClientsPort, {
                    bindEffect,
                } as unknown as ServiceHealthClientsPort['Service']),
                Effect.provideService(ScreenReadService, reads),
                Effect.provideService(ServiceHealthHistoryRepository, {
                    read: readHistory,
                } as unknown as ServiceHealthHistoryRepository['Service'])
            ) as unknown as Effect.Effect<ServiceHealthView>
        )

    return { run, listContainers, listDeployments, readHistory }
}

describe('the service Health tab history', () => {
    it('returns the stored series, uptime, last probe and alert booleans', async () => {
        const { run, readHistory } = makeService()

        const view = await run()

        expect(readHistory).toHaveBeenCalledWith(SERVICE_ID)
        expect(view.historyStored).toBe(true)
        expect(view.history).toEqual(snapshot().history)
        expect(view.uptime).toEqual(snapshot().uptime)
        expect(view.lastProbe).toEqual(snapshot().lastProbe)
        expect(view.alerting).toEqual({
            enabled: true,
            webhookConfigured: true,
            emailConfigured: false,
            lastFailureAt: '2026-12-08T10:00:00.000Z',
            lastRecoveryAt: '2026-12-08T11:00:00.000Z',
        })
        expect(Object.keys(view.alerting ?? {})).toEqual([
            'enabled',
            'webhookConfigured',
            'emailConfigured',
            'lastFailureAt',
            'lastRecoveryAt',
        ])
        expect(view.notChecked).toEqual([])
        expect(view.denied).toEqual([])
    })

    it('keeps an empty store honest instead of inventing a sample', async () => {
        const { run } = makeService({
            history: () => Effect.succeed(emptySnapshot()),
        })

        const view = await run()

        expect(view.historyStored).toBe(true)
        expect(view.history?.points).toEqual([])
        expect(view.history?.truncated).toBe(false)
        expect(view.uptime).toEqual({
            day: { percentage: null, samples: 0, state: 'unknown' },
            week: { percentage: null, samples: 0, state: 'unknown' },
            month: { percentage: null, samples: 0, state: 'unknown' },
        })
        expect(view.lastProbe).toBeNull()
        expect(view.alerting).toBeNull()
        expect(view.notChecked).toEqual([])
    })

    it('degrades a failed history read without dropping containers or deployments', async () => {
        const { run } = makeService({ history: failure })

        const view = await run()

        expect(view.historyStored).toBe(false)
        expect(view.history).toBeNull()
        expect(view.uptime).toBeNull()
        expect(view.lastProbe).toBeNull()
        expect(view.alerting).toBeNull()
        expect(view.notChecked).toEqual(['history'])
        expect(view.denied).toEqual([])
        expect(view.containers.map((container) => container.id)).toEqual([
            CONTAINER_ID,
        ])
        expect(view.deployments.map((deployment) => deployment.id)).toEqual([
            DEPLOYMENT_ID,
        ])
    })

    it('keeps the containers and deployments failure behavior unchanged', async () => {
        const { run } = makeService({
            containers: () => Effect.fail(new Error('runtime unavailable')),
            deployments: () => Effect.fail(new Error('project unavailable')),
        })

        const view = await run()

        expect(view.containers).toEqual([])
        expect(view.deployments).toEqual([])
        expect(view.notChecked).toEqual(['containers', 'deployments'])
        expect(view.denied).toEqual([])
        expect(view.historyStored).toBe(true)
    })
})
