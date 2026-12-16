import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import {
    RuntimeDatabasePort,
    RuntimeDb,
} from '../../../../core/database/runtime-db'
import { RuntimeConflict } from '../../../../core/runtime.errors'
import { SecretRotationRepository } from '../repositories/secret-rotation.repository'

import { ManagedDatabaseRotationTarget } from './managed-database-rotation.target'

import type { RotationTargetResult } from './rotation-target.types'

const NOW = new Date('2026-12-09T12:00:00.000Z')
const DB_ID = '11111111-1111-4111-8111-111111111111'

type Row = {
    readonly id: string
    readonly projectId: string
    readonly name: string
    readonly engine: string
    readonly username: string
    readonly databaseName: string
    readonly metadata: Record<string, unknown> | null
    readonly password: string
}

const row = (overrides: Partial<Row> = {}): Row => ({
    id: DB_ID,
    projectId: '22222222-2222-4222-8222-222222222222',
    name: 'cache',
    engine: 'redis',
    username: 'default',
    databaseName: '0',
    metadata: null,
    password: 'b'.repeat(48),
    ...overrides,
})

function harness(options: {
    readonly database?: Row | null
    readonly storeFails?: boolean
    readonly tasks?: unknown[]
    readonly execFails?: boolean
}) {
    const execCalls: unknown[][] = []
    const repository = {
        findManagedDatabase: vi.fn(() =>
            Effect.succeed(
                options.database === undefined ? row() : options.database
            )
        ),
        updateManagedDatabasePassword: vi.fn((id: string, password: string) =>
            options.storeFails
                ? Effect.fail(
                      new RuntimeConflict({
                          reason: 'store failed for ' + id + password,
                      })
                  )
                : Effect.succeed(undefined)
        ),
    }
    const docker = {
        swarmServices: {
            listTasks: vi.fn(() =>
                Effect.succeed(
                    options.tasks ?? [
                        {
                            Status: {
                                State: 'running',
                                ContainerStatus: { ContainerID: 'container-1' },
                            },
                        },
                    ]
                )
            ),
        },
        exec: {
            run: vi.fn((containerId: string, command: string[]) => {
                execCalls.push([containerId, command])
                return options.execFails
                    ? Effect.fail(new Error('exec failed'))
                    : Effect.succeed(undefined)
            }),
        },
    }
    const target = new ManagedDatabaseRotationTarget.live()

    const execute = (): Promise<RotationTargetResult> =>
        Effect.runPromise(
            target
                .rotate({
                    target: {
                        kind: 'managed_database_user',
                        databaseId: DB_ID,
                    },
                    policyId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
                    policyName: 'cache password',
                    organizationId: 'org-1',
                    runId: 'run-1',
                } as never)
                .pipe(
                    Effect.provideService(
                        SecretRotationRepository,
                        repository as never
                    ),
                    Effect.provideService(DockerEngine, docker as never),
                    Effect.provideService(RuntimeDb, {} as never),
                    Effect.provideService(RuntimeDatabasePort, {} as never)
                ) as Effect.Effect<RotationTargetResult>
        )
    return { execute, repository, docker, execCalls }
}

describe('ManagedDatabaseRotationTarget', () => {
    it('rotates Redis with old/new auth via redis-cli CONFIG SET requirepass', async () => {
        const world = harness({})
        const result = await world.execute()
        expect(result.status).toBe('succeeded')
        if (result.status === 'succeeded') {
            expect(result.detail).toMatchObject({
                adapter: 'docker-exec',
                databaseId: DB_ID,
                engine: 'redis',
                username: 'default',
                storage: 'managed_databases.password',
            })
        }
        expect(world.execCalls).toHaveLength(1)
        const command = world.execCalls[0]![1] as string[]
        const script = command.join(' ')
        expect(script).toContain('redis-cli')
        expect(script).toContain('CONFIG SET requirepass')
        expect(script).toContain('b'.repeat(48))
        expect(
            world.repository.updateManagedDatabasePassword
        ).toHaveBeenCalledTimes(1)
        const newPassword = world.repository.updateManagedDatabasePassword.mock
            .calls[0]![1] as string
        expect(script).toContain(newPassword)
        expect(JSON.stringify(result)).not.toContain(newPassword)
    })

    it('reports an unsupported engine as unsupported naming the engine', async () => {
        const world = harness({ database: row({ engine: 'cassandra' }) })
        const result = await world.execute()
        expect(result.status).toBe('unsupported')
        if (result.status === 'unsupported')
            expect(result.reason).toContain('cassandra')
        expect(world.execCalls).toHaveLength(0)
    })

    it('fails when the database is missing or has no running task', async () => {
        const missing = harness({ database: null })
        const missingResult = await missing.execute()
        expect(missingResult.status).toBe('failed')
        if (missingResult.status === 'failed')
            expect(missingResult.reason).toContain('was not found')

        const stopped = harness({ tasks: [] })
        const stoppedResult = await stopped.execute()
        expect(stoppedResult.status).toBe('failed')
        if (stoppedResult.status === 'failed')
            expect(stoppedResult.reason).toContain('no running task')
    })

    it('fails without echoing the new password when exec rejects the command', async () => {
        const world = harness({ execFails: true })
        const result = await world.execute()
        expect(result.status).toBe('failed')
        if (result.status === 'failed') {
            expect(result.reason).toContain('redis password change failed')
            expect(result.reason).not.toMatch(/[0-9a-f]{48}/)
        }
        expect(
            world.repository.updateManagedDatabasePassword
        ).not.toHaveBeenCalled()
    })

    it('rolls back to the previous password when storing the new one fails', async () => {
        const world = harness({ storeFails: true })
        const result = await world.execute()
        expect(result.status).toBe('failed')
        if (result.status === 'failed') {
            expect(result.reason).toContain('previous password was restored')
        }
        expect(world.execCalls).toHaveLength(2)
        const rollback = (world.execCalls[1]![1] as string[]).join(' ')
        expect(rollback).toContain('b'.repeat(48))
        const attemptedNew = world.repository.updateManagedDatabasePassword.mock
            .calls[0]![1] as string
        expect(rollback).toContain(attemptedNew)
    })
})
