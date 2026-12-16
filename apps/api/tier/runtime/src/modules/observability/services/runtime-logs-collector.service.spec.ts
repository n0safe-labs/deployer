import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { RuntimeLogsRepositoryPort } from '../logs.ports'
import { RuntimeLogDrainSink } from '../runtime-log-drain.sink'
import { RuntimeLogRetention } from './runtime-log-retention.service'
import { RuntimeLogsCollector } from './runtime-logs-collector.service'

import type { ParsedRuntimeLog } from '../logs.parse'
import type { LogDrainRecord } from '../../deployment/log-drains/log-drain/log-drain.types'
import type { RuntimeLogsRepositoryShape } from '../logs.ports'

const NOW = new Date('2026-12-15T12:00:00.000Z')
const SERVICE_ID = '11111111-1111-4111-8111-111111111111'

const container = {
    Id: 'container-1',
    Names: ['/api-1'],
    Labels: {
        'deployer.service_id': SERVICE_ID,
        'deployer.project_id': '22222222-2222-4222-8222-222222222222',
        'deployer.deployment_id': '33333333-3333-4333-8333-333333333333',
        'deployer.environment': 'production',
    },
}

function setup(
    options: { sinkThrows?: boolean; nodeId?: () => string | null } = {}
) {
    const insertedFingerprints = new Set<string>()
    const insertLogsNew = vi.fn(
        async (
            lines: readonly ParsedRuntimeLog[]
        ): Promise<ParsedRuntimeLog[]> => {
            const fresh = lines.filter((line) => {
                if (insertedFingerprints.has(line.fingerprint)) return false
                insertedFingerprints.add(line.fingerprint)
                return true
            })
            return fresh
        }
    )
    const repository: RuntimeLogsRepositoryShape = {
        page: vi.fn(),
        explore: vi.fn(),
        streamPage: vi.fn(),
        latestByContainer: vi.fn(() => Promise.resolve(new Map())),
        insertLogs: vi.fn(),
        insertLogsNew,
        readRetentionPolicy: vi.fn(),
        prune: vi.fn(() => Promise.resolve()),
    }
    const retained: LogDrainRecord[] = []
    const sink = {
        record: vi.fn((records: readonly LogDrainRecord[]) => {
            if (options.sinkThrows === true)
                throw new Error('drain sink exploded')
            retained.push(...records)
        }),
    }
    const docker = {
        containers: {
            list: vi.fn(() =>
                Effect.succeed([
                    container,
                    { Id: 'ignored', Names: ['/unmanaged'], Labels: {} },
                ])
            ),
        },
        logs: {
            read: vi.fn((_id: string, opts: { stdout?: boolean }) =>
                Effect.succeed(
                    opts.stdout === true
                        ? '2026-12-15T11:59:59.000Z listening on :3000\n'
                        : '2026-12-15T11:59:59.500Z WARN slow query\n'
                )
            ),
        },
    }
    const collector = new RuntimeLogsCollector.live({
        now: () => NOW.getTime(),
        ...(options.nodeId === undefined ? {} : { nodeId: options.nodeId }),
    })
    const run = () =>
        Effect.runPromise(
            collector.collectOnce().pipe(
                Effect.provideService(DockerEngine, docker as never),
                Effect.provideService(RuntimeLogsRepositoryPort, repository),
                Effect.provideService(RuntimeLogDrainSink, sink),
                Effect.provideService(RuntimeLogRetention, {
                    effective: () =>
                        Effect.succeed({
                            enabled: true,
                            days: 7,
                            maxRows: 200_000,
                            source: 'default' as const,
                            configurationError: null,
                        }),
                })
            )
        )
    return { run, repository, sink, retained, insertLogsNew }
}

describe('RuntimeLogsCollector log-drain feed', () => {
    it('records only newly persisted runtime lines into the drain sink', async () => {
        const { run, repository, sink, retained } = setup()

        const first = await run()

        expect(first).toMatchObject({
            containers: 1,
            parsed: 2,
            stored: 2,
        })
        expect(repository.prune).toHaveBeenCalledTimes(1)
        expect(sink.record).toHaveBeenCalledTimes(1)
        expect(retained).toHaveLength(2)
        expect(retained[0]).toMatchObject({
            deploymentId: '33333333-3333-4333-8333-333333333333',
            serviceId: SERVICE_ID,
            projectId: '22222222-2222-4222-8222-222222222222',
            serviceName: null,
            environment: 'production',
            level: 'info',
            phase: null,
            step: null,
            stage: null,
        })
        expect(retained[1]).toMatchObject({
            level: 'warn',
            message: 'WARN slow query',
        })
        expect(retained[0]?.id).toMatch(/^[0-9a-f]{64}$/)

        // A replayed overlapping read inserts no rows, so nothing is sent twice.
        const second = await run()
        expect(second).toMatchObject({ parsed: 2, stored: 0 })
        expect(sink.record).toHaveBeenCalledTimes(1)
        expect(retained).toHaveLength(2)
    })

    it('keeps storing and pruning when the drain sink throws', async () => {
        const { run, repository, sink } = setup({ sinkThrows: true })

        const result = await run()

        expect(result).toMatchObject({
            containers: 1,
            parsed: 2,
            stored: 2,
        })
        expect(sink.record).toHaveBeenCalledTimes(1)
        expect(repository.insertLogsNew).toHaveBeenCalledTimes(1)
        expect(repository.prune).toHaveBeenCalledTimes(1)
    })
})

describe('RuntimeLogsCollector node attribution', () => {
    it('stamps every collected line with the real node id when one is bound', async () => {
        const { run, insertLogsNew } = setup({ nodeId: () => 'node-7' })
        await run()
        const lines = (
            insertLogsNew.mock.calls[0] as unknown[] | undefined
        )?.[0] as readonly ParsedRuntimeLog[] | undefined
        expect(lines?.length).toBe(2)
        expect(lines?.every((line) => line.nodeId === 'node-7')).toBe(true)
    })

    it('stores null when no node identity is bound instead of fabricating one', async () => {
        const { run, insertLogsNew } = setup({ nodeId: () => '   ' })
        await run()
        const lines = (
            insertLogsNew.mock.calls[0] as unknown[] | undefined
        )?.[0] as readonly ParsedRuntimeLog[] | undefined
        expect(lines?.every((line) => line.nodeId === null)).toBe(true)
    })
})
