import { describe, expect, it } from 'vitest'

import type { SetupStreamEvent } from '@deployer/contracts-entities'
import type { DockerEngineShape } from '@deployer/docker'

import type { OrchestrationStreamService } from '@/modules/setup-progress/services/orchestration-stream.service'

import {
    InstallJobFailed,
    InstallJobService,
    type InstallJobRunInput,
} from './install-job.service'

const PASSWORD = 'Sup3r-secret-pw!'
const DB_PASSWORD = 'db-pass-777'
const INPUT: InstallJobRunInput = {
    databaseUrl: `postgres://app:${DB_PASSWORD}@compose-global-db:5432/deployer`,
    adminName: 'Ada',
    adminEmail: 'ada@example.com',
    adminPassword: PASSWORD,
}

const docker = {} as unknown as DockerEngineShape

function make(env: Record<string, string | undefined> = {}) {
    const events: SetupStreamEvent[] = []
    const orchestration = {
        forward: (event: SetupStreamEvent) => {
            events.push(event)
        },
    } as unknown as OrchestrationStreamService['Service']
    const service = new InstallJobService.live(docker, orchestration, env)
    return { service, events }
}

async function failureOf(promise: Promise<unknown>): Promise<Error> {
    try {
        await promise
    } catch (error) {
        if (error instanceof Error) return error
    }
    throw new Error('expected the call to fail')
}

describe('InstallJobService.runLocalProvisioning', () => {
    it('runs the direct provisioning work on the six-step timeline without a container', async () => {
        const { service, events } = make()
        const work: string[] = []
        const result = await service.runLocalProvisioning(INPUT, {
            migrate: async () => {
                work.push('migrate')
            },
            seed: async () => {
                work.push('seed')
            },
        })

        expect(work).toEqual(['migrate', 'seed'])
        expect(events.some((e) => e.type === 'step_detail')).toBe(true)
        expect(events.some((e) => e.type === 'completed')).toBe(false)
        const text = JSON.stringify(events)
        expect(text).not.toContain(PASSWORD)
        expect(text).not.toContain(DB_PASSWORD)
        // The database host is still visible, for the operator.
        expect(text).toContain('compose-global-db')

        service.complete(result)

        const types = new Set(events.map((e) => e.type))
        expect(types).toEqual(
            new Set(['step_detail', 'snapshot', 'log', 'completed'])
        )
        const snapshots = events.flatMap((e) =>
            e.type === 'snapshot' ? [e] : []
        )
        const last = snapshots.at(-1)
        expect(last?.steps.map((s) => [s.id, s.status])).toEqual([
            ['provision_database', 'completed'],
            ['ensure_empty', 'completed'],
            ['run_migrations', 'completed'],
            ['seed_initial_data', 'completed'],
            ['register_node', 'completed'],
            ['finalize', 'completed'],
        ])
        // The completion event comes last: the node is configured and the
        // ingress has converged by the time `complete()` emits it.
        expect(events.at(-1)?.type).toBe('completed')
    })

    it('fails and redacts secrets when provisioning work fails', async () => {
        const { service, events } = make()
        const error = await failureOf(
            service.runLocalProvisioning(INPUT, {
                migrate: async () => {
                    throw new Error(`boom ${PASSWORD} ${DB_PASSWORD}`)
                },
                seed: async () => undefined,
            })
        )
        expect(error).toBeInstanceOf(InstallJobFailed)
        expect(error.message).toContain('boom')
        expect(error.message).not.toContain(PASSWORD)
        expect(error.message).not.toContain(DB_PASSWORD)

        const text = JSON.stringify(events)
        expect(text).not.toContain(PASSWORD)
        expect(text).not.toContain(DB_PASSWORD)
        expect(events.some((e) => e.type === 'completed')).toBe(false)
        const failed = events
            .flatMap((e) => (e.type === 'snapshot' ? [e] : []))
            .at(-1)
            ?.steps.find((s) => s.id === 'run_migrations')
        expect(failed?.status).toBe('failed')
    })
})

describe('InstallJobService.complete', () => {
    it('emits the terminal only once for a successful run', async () => {
        const { service, events } = make()
        const result = await service.runLocalProvisioning(INPUT, {
            migrate: async () => undefined,
            seed: async () => undefined,
        })
        service.complete(result)
        service.complete(result)
        expect(events.filter((e) => e.type === 'completed')).toHaveLength(1)
    })

    it('is a no-op without a successful run', () => {
        const { service, events } = make()
        service.complete({
            nodeId: 'n',
            databaseUrl: INPUT.databaseUrl,
        })
        expect(events).toEqual([])
    })
})
