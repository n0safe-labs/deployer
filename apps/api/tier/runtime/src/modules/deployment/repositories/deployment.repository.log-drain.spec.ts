import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { deploymentLogs } from '@deployer/schema/global/runtime/deployment'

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
    const db = {
        insert(table: unknown) {
            if (table !== deploymentLogs)
                return { values: () => Effect.succeed(undefined) }
            return {
                values: () => ({
                    returning: () => Effect.succeed([createdRow]),
                }),
            }
        },
        select() {
            const chain = {
                from: () => chain,
                leftJoin: () => chain,
                where: () => chain,
                limit: () =>
                    Effect.succeed([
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
        transaction(
            run: (tx: never) => Effect.Effect<unknown, unknown, unknown>
        ) {
            return Effect.suspend(() => run(db as never))
        },
    }
    return db
}

describe('DeploymentRepository log-drain isolation', () => {
    it('returns the persisted log even when the drain sink throws', async () => {
        const record = vi.fn(() => {
            throw new Error('drain queue is broken')
        })
        const repository = new DeploymentRepository(
            { db: fakeDb() } as never,
            {
                record,
            },
            undefined,
            undefined,
            {
                call: () =>
                    Effect.succeed({
                        services: [
                            {
                                id: '33333333-3333-4333-8333-333333333333',
                                projectId:
                                    '44444444-4444-4444-8444-444444444444',
                                name: 'api',
                            },
                        ],
                    }),
            } as never
        )

        const log = await Effect.runPromise(
            repository.insertLog('22222222-2222-4222-8222-222222222222', {
                message: 'build started',
                phase: 'building',
                step: 'build_started',
                stage: 'build',
                service: 'api',
            })
        )
        expect(log).toMatchObject({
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
        const repository = new DeploymentRepository({
            db: fakeDb(),
        } as never)
        const log = await Effect.runPromise(
            repository.insertLog('22222222-2222-4222-8222-222222222222', {
                message: 'build started',
            })
        )
        expect(log).toMatchObject({ message: 'build started' })
    })
})
