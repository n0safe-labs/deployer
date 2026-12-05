import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

const tx = vi.hoisted((): { value: unknown } => ({ value: undefined }))

vi.mock('../../../core/database/runtime-db', () => ({
    runtimeDbOver: () => ({
        use: (fn: (value: never) => Promise<unknown>) =>
            Effect.promise(() => fn(tx.value as never)),
        transaction: (effect: Effect.Effect<unknown, unknown, unknown>) =>
            effect,
    }),
}))

import { deploymentLogs } from '@deployer/nest-schema/global/runtime/deployment'

import { DeploymentRepository } from './deployment.repository'

const createdRow = {
    id: '11111111-1111-4111-8111-111111111111',
    deploymentId: '22222222-2222-4222-8222-222222222222',
    level: 'info',
    message: 'build started',
    phase: 'building',
    step: 'build_started',
    service: 'api',
    stage: 'build',
    metadata: null,
    timestamp: new Date('2026-01-01T00:00:00.000Z'),
}

function fakeDb() {
    return {
        insert(table: unknown) {
            if (table !== deploymentLogs)
                return { values: () => Promise.resolve(undefined) }
            return {
                values: () => ({
                    returning: () => Promise.resolve([createdRow]),
                }),
            }
        },
        select() {
            const chain = {
                from: () => chain,
                leftJoin: () => chain,
                where: () => chain,
                limit: () =>
                    Promise.resolve([
                        {
                            serviceId: '33333333-3333-4333-8333-333333333333',
                            projectId: '44444444-4444-4444-8444-444444444444',
                            serviceName: 'api',
                            environment: 'production',
                        },
                    ]),
            }
            return chain
        },
    }
}

describe('DeploymentRepository log-drain isolation', () => {
    beforeEach(() => {
        tx.value = undefined
    })

    it('returns the persisted log even when the drain sink throws', async () => {
        tx.value = fakeDb()
        const record = vi.fn(() => {
            throw new Error('drain queue is broken')
        })
        const repository = new DeploymentRepository({ db: tx.value } as never, {
            record,
        })

        await expect(
            repository.insertLog('22222222-2222-4222-8222-222222222222', {
                message: 'build started',
                phase: 'building',
                step: 'build_started',
                stage: 'build',
                service: 'api',
            })
        ).resolves.toMatchObject({
            id: createdRow.id,
            message: 'build started',
        })
        expect(record).toHaveBeenCalledWith(
            expect.objectContaining({
                serviceId: '33333333-3333-4333-8333-333333333333',
                projectId: '44444444-4444-4444-8444-444444444444',
                environment: 'production',
                serviceName: 'api',
            })
        )
    })

    it('works without a sink (the default construction)', async () => {
        tx.value = fakeDb()
        const repository = new DeploymentRepository({
            db: tx.value,
        } as never)
        await expect(
            repository.insertLog('22222222-2222-4222-8222-222222222222', {
                message: 'build started',
            })
        ).resolves.toMatchObject({ message: 'build started' })
    })
})
