import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { DockerEngine } from '@deployer/docker'

import { DeploymentRepositoryPort } from '../../ports/deployment.ports'

import { OrphanReconciliationService } from './orphan-reconciliation.service'

const labels = (deploymentId: string) => ({
    'deployer.managed': 'true',
    'deployer.managed_reason': 'deployment_execution',
    'deployer.deployment_id': deploymentId,
})

function setup() {
    const removeIfExists = vi.fn(() => Effect.void)
    const removeService = vi.fn(() => Effect.void)
    const repository = {
        // Only `known` still has a row; `gone` does not.
        findExistingDeploymentIds: vi.fn(() => Promise.resolve(['known'])),
    }
    const docker = {
        containers: {
            list: vi.fn(() =>
                Effect.succeed([
                    {
                        Id: 'c1',
                        Names: ['/deployer-known'],
                        Labels: labels('known'),
                    },
                    {
                        Id: 'c2',
                        Names: ['/deployer-gone'],
                        Labels: labels('gone'),
                    },
                ])
            ),
            removeIfExists,
        },
        swarmServices: {
            list: vi.fn(() =>
                Effect.succeed([
                    { ID: 's1', Spec: { Labels: labels('known') } },
                    { ID: 's2', Spec: { Labels: labels('gone') } },
                ])
            ),
            remove: removeService,
        },
    }

    const run = (dryRun: boolean) =>
        Effect.runPromise(
            Effect.gen(function* () {
                const reconciler = yield* OrphanReconciliationService
                return yield* reconciler.reconcile({ dryRun })
            }).pipe(
                Effect.provideService(
                    OrphanReconciliationService,
                    new OrphanReconciliationService.live()
                ),
                Effect.provideService(
                    DeploymentRepositoryPort,
                    repository as never
                ),
                Effect.provideService(DockerEngine, docker as never)
            )
        )

    return { run, removeIfExists, removeService }
}

describe('OrphanReconciliationService', () => {
    beforeEach(() => {
        vi.clearAllMocks()
    })

    it('reports unclaimed resources without removing them in dry-run', async () => {
        const { run, removeIfExists, removeService } = setup()

        const result = await run(true)

        expect(result.orphanedContainers).toEqual(['deployer-gone'])
        expect(result.orphanedServices).toEqual(['s2'])
        expect(result.removed).toEqual([])
        expect(removeIfExists).not.toHaveBeenCalled()
        expect(removeService).not.toHaveBeenCalled()
    })

    it('removes unclaimed containers and services when not a dry-run', async () => {
        const { run, removeIfExists, removeService } = setup()

        const result = await run(false)

        expect(removeIfExists).toHaveBeenCalledWith('deployer-gone')
        expect(removeService).toHaveBeenCalledWith('s2')
        expect(result.removed).toEqual(['deployer-gone', 's2'])
    })
})
