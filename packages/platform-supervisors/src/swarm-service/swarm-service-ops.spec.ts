import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import {
    DockerNotFound,
    DockerUnavailable,
    type DockerEngineShape,
} from '@deployer/docker'

import { SwarmServiceOpsLive } from './swarm-service-ops'

const service = {
    ID: 'svc',
    CreatedAt: 'c',
    UpdatedAt: 'u',
    Spec: { Name: 'svc' },
}

const opsWith = (listTasks: () => Effect.Effect<never, unknown>) =>
    new SwarmServiceOpsLive({
        swarmCluster: {},
        networks: {},
        swarmServices: {
            inspect: () => Effect.succeed(service),
            listTasks,
        },
    } as unknown as DockerEngineShape)

const run = <A>(effect: Effect.Effect<A, unknown>) => Effect.runPromise(effect)

describe('SwarmServiceOpsLive task counts', () => {
    it('propagates an engine failure instead of reporting 0/0 tasks', async () => {
        const ops = opsWith(() =>
            Effect.fail(new DockerUnavailable({ reason: 'engine down' }))
        )
        await expect(run(ops.serviceHealth('svc'))).rejects.toMatchObject({
            _tag: 'DockerUnavailable',
        })
    })

    it('reports 0/0 only when the service is not found', async () => {
        const ops = opsWith(() =>
            Effect.fail(new DockerNotFound({ resource: 'svc' }))
        )
        expect(await run(ops.serviceHealth('svc'))).toMatchObject({
            runningTasks: 0,
            totalTasks: 0,
        })
    })
})
