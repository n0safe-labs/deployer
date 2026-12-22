import { describe, expect, it, vi } from 'vitest'

import { runtimeLogs } from '@deployer/schema/global/runtime/logs'

import { RuntimeLogsRepository } from './runtime-logs.repository'

import type { ParsedRuntimeLog } from '../logs.parse'

const line = (fingerprint: string): ParsedRuntimeLog => ({
    fingerprint,
    containerId: 'container-1',
    containerName: 'api-1',
    nodeId: null,
    serviceId: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    deploymentId: '33333333-3333-4333-8333-333333333333',
    environment: 'production',
    stream: 'stdout',
    level: 'info',
    message: `line ${fingerprint}`,
    occurredAt: new Date('2026-12-15T10:00:00.000Z'),
})

describe('RuntimeLogsRepository.insertLogsNew', () => {
    it('returns only input lines whose fingerprint was actually inserted', async () => {
        const onConflictDoNothing = vi.fn(() => ({
            returning: vi.fn(() =>
                Promise.resolve([{ fingerprint: 'a' }, { fingerprint: 'c' }])
            ),
        }))
        const values = vi.fn(() => ({ onConflictDoNothing }))
        const insert = vi.fn(() => ({ values }))
        const repository = new RuntimeLogsRepository({
            db: { insert },
        } as never)

        const result = await repository.insertLogsNew([
            line('a'),
            line('b'),
            line('c'),
        ])

        expect(insert).toHaveBeenCalledWith(runtimeLogs)
        expect(onConflictDoNothing).toHaveBeenCalledWith({
            target: runtimeLogs.fingerprint,
        })
        expect(result.map((item) => item.fingerprint)).toEqual(['a', 'c'])
    })

    it('returns nothing for an empty batch without touching the database', async () => {
        const insert = vi.fn()
        const repository = new RuntimeLogsRepository({
            db: { insert },
        } as never)

        await expect(repository.insertLogsNew([])).resolves.toEqual([])
        expect(insert).not.toHaveBeenCalled()
    })
})
