import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import type { NodeConfigRow } from '@deployer/node-state'
import type { OrchestratorServices } from '@deployer/orchestrator-contracts'
import type { UpgradeRunRow } from '@deployer/schema/local'

import { testEnvService } from '@/test-support/env'

import { UpgradeCoordinator } from './upgrade-coordinator.service'

import type {
    NewUpgradeRun,
    UpgradeRepositoryShape,
    UpgradeRunPatch,
} from './upgrade.repository'
import type { OrchestratorService } from '../orchestrator/orchestrator.service'
import type { PlatformServicesService } from '../orchestrator/platform-services.service'
import type { ProvisioningService } from '../provisioning/provisioning/provisioning.service'

const TIER = ['bff', 'health', 'identity', 'project', 'fleet', 'runtime']

const healthyServices: OrchestratorServices = {
    mode: 'swarm',
    notChecked: [],
    generatedAt: new Date().toISOString(),
    services: TIER.map((name) => ({
        name,
        engineName: `svc-${name}`,
        address: `http://svc-${name}:3000`,
        port: 3000,
        role: 'control-plane',
        description: '',
        desiredReplicas: 1,
        runningReplicas: 1,
        dependsOn: [],
        processes: [],
    })),
}

function makeRepository() {
    let row: UpgradeRunRow | null = null
    const repository = {
        latest: () => Effect.succeed(row),
        find: (planId: string) =>
            Effect.succeed(row?.planId === planId ? row : null),
        findByOperation: (operationId: string) =>
            Effect.succeed(row?.operationId === operationId ? row : null),
        create: (input: NewUpgradeRun) => {
            row = {
                planId: input.planId,
                operationId: input.operationId ?? null,
                status: input.status ?? 'planned',
                currentVersion: input.currentVersion ?? null,
                targetVersion: input.targetVersion,
                imageSource: input.imageSource,
                imagesJson: input.imagesJson,
                detail: input.detail ?? null,
                createdAt: input.createdAt,
                updatedAt: new Date().toISOString(),
            }
            return Effect.succeed(row)
        },
        update: (planId: string, patch: UpgradeRunPatch) => {
            if (row?.planId !== planId) {
                return Effect.succeed(null)
            }
            row = { ...row, ...patch }
            return Effect.succeed(row)
        },
    } satisfies UpgradeRepositoryShape
    return { repository, current: () => row }
}

const nodeRow = {
    id: 1,
    nodeId: 'node-1',
    strategy: 'local',
    setupState: 'setup_done',
    deployerVersion: '1.0.0',
    upgradedAtVersion: null,
    databaseUrl: null,
    databaseProvisioning: null,
    configuredAt: null,
    meshUrlsSnapshot: [],
} as unknown as NodeConfigRow

function makeService(options: { imagePresent?: boolean } = {}) {
    const { repository } = makeRepository()
    let node: NodeConfigRow = { ...nodeRow }
    const nodeConfig = {
        find: () => Effect.succeed(node),
        upsert: (data: Omit<NodeConfigRow, 'id'>) => {
            node = { ...data, id: 1 }
            return Effect.succeed(node)
        },
    } as unknown as ConstructorParameters<typeof UpgradeCoordinator.live>[1]
    const docker = {
        images: {
            exists: () => Effect.succeed(options.imagePresent ?? true),
        },
    } as unknown as DockerEngineShape
    const orchestrator = {
        status: () =>
            Effect.succeed({
                mode: 'swarm' as const,
                phase: 'running' as const,
                setupState: 'setup_done',
            }),
    } as unknown as OrchestratorService['Service']
    const provision = vi.fn(() =>
        Effect.succeed({ apiUrl: 'http://svc-bff:3005', services: TIER })
    )
    const provisioning = {
        provision,
    } as unknown as ProvisioningService['Service']
    const platform = {
        read: () => Effect.succeed(healthyServices),
    } as unknown as PlatformServicesService['Service']
    const env = testEnvService({
        DEPLOYER_RELEASE_VERSION: '2.0.0',
        NODE_AGENT_SWARM_MODE: 'false',
        NODE_AGENT_IMAGE: '',
    })

    const service = new UpgradeCoordinator.live(
        repository,
        nodeConfig,
        env,
        docker,
        orchestrator,
        provisioning,
        platform
    )
    return { service, provision, node: () => node }
}

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(effect)

const images = [
    { key: 'bff', ref: 'registry.example/deployer/bff@sha256:aaaaaaaa' },
]

describe('UpgradeCoordinator', () => {
    it('plans, begins with a verified backup and stamps upgrade_in_progress', async () => {
        const { service, node } = makeService()

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                currentVersion: '1.0.0',
                imageSource: 'registry',
                images,
            })
        )
        expect(plan.planId).toContain('upgrade-')
        expect(plan.images).toEqual(images)

        const begun = await run(
            service.begin({ planId: plan.planId, backupVerified: true })
        )
        expect(begun.status).toBe('backup_verified')
        expect(begun.operationId).not.toBeNull()
        expect(node().setupState).toBe('upgrade_in_progress')
    })

    it('converges the tier, health-gates it and stamps the upgraded version', async () => {
        const { service, provision, node } = makeService()

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                currentVersion: '1.0.0',
                images,
            })
        )
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(provision).toHaveBeenCalledOnce()
        expect(node().setupState).toBe('setup_done')
        expect(node().upgradedAtVersion).toBe('2.0.0')
        expect(node().deployerVersion).toBe('1.0.0')

        const status = await run(service.status())
        expect(status.status).toBe('succeeded')
    })

    it('records upgrade_failed when a planned image is not present', async () => {
        const { service, provision, node } = makeService({
            imagePresent: false,
        })

        const plan = await run(service.plan({ targetVersion: '2.0.0', images }))
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('failed')
        expect(applied.detail).toContain('UPGRADE_IMAGE_MISSING')
        expect(provision).not.toHaveBeenCalled()
        expect(node().setupState).toBe('upgrade_failed')
    })

    it('rejects an unknown plan', async () => {
        const { service } = makeService()
        await expect(
            run(service.begin({ planId: 'upgrade-missing' }))
        ).rejects.toThrow(/No upgrade plan/)
    })
})
