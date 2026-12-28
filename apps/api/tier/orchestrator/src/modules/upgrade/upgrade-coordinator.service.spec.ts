import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import type { DockerEngineShape } from '@deployer/docker'
import type { DbService } from '@deployer/env'
import type { NodeConfigRow } from '@deployer/node-state'
import type { OrchestratorServices } from '@deployer/orchestrator-contracts'
import type { PlatformServiceName } from '@deployer/release'
import {
    hasServiceMigrations,
    listServiceMigrations,
} from '@deployer/schema'
import {
    DEPLOYED_RELEASE_KEY,
    type DeployedReleaseRow,
    type DeployedServiceRecord,
    type UpgradeRunRow,
} from '@deployer/schema/local'

import { testEnvService } from '@/test-support/env'

import { TierProvisioningFailed } from '../provisioning/provisioning.errors'

import { UpgradeCoordinator } from './upgrade-coordinator.service'

import type {
    SaveDeployedReleaseInput,
    UpgradeRepositoryShape,
    UpgradeRunPatch,
} from './upgrade.repository'
import type { NewUpgradeRun } from './upgrade.repository'
import type { OrchestratorService } from '../orchestrator/orchestrator.service'
import type { PlatformServicesService } from '../orchestrator/platform-services.service'
import type { ProvisioningService } from '../provisioning/provisioning.service'
import type {
    TierImageOverrides,
    TierVersionOverrides,
} from '../provisioning/services-tier-provisioner/services-tier-provisioner.service'
import type { ReleaseImage } from '../service-release/deployed-release'
import type { ServiceDatabaseProvisionerShape } from '../service-release/service-database'

const TIER = [
    'bff',
    'health',
    'identity',
    'project',
    'fleet',
    'runtime',
    'jobs',
    'agent',
    'execution-worker',
    'delivery-worker',
    'maintenance-worker',
    'reconciliation-worker',
]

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

const imageOf = (name: string, version: string): string =>
    `registry.example/deployer/${name}:${version}`

const image = (name: string, version = '2.0.0'): ReleaseImage => ({
    key: name,
    ref: imageOf(name, version),
    version,
})

const latestMigrationOf = (name: PlatformServiceName): string | null => {
    if (!hasServiceMigrations(name)) return null
    const migrations = listServiceMigrations(name)
    return migrations[migrations.length - 1]?.name ?? null
}

const deployed = (
    name: PlatformServiceName,
    version = '1.0.0'
): DeployedServiceRecord => ({
    name,
    version,
    image: imageOf(name, version),
})

const releaseRow = (
    services: readonly DeployedServiceRecord[],
    releaseVersion = '1.0.0'
): DeployedReleaseRow => ({
    key: DEPLOYED_RELEASE_KEY,
    releaseVersion,
    servicesJson: [...services],
    updatedAt: new Date().toISOString(),
})

function makeRepository(
    initial: DeployedReleaseRow | null = null,
    initialRow: UpgradeRunRow | null = null
) {
    let row: UpgradeRunRow | null = initialRow
    let saved: DeployedReleaseRow | null = initial
    const saves: SaveDeployedReleaseInput[] = []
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
                servicesJson: input.servicesJson ?? null,
                previousServicesJson: input.previousServicesJson ?? null,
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
        deployedRelease: () => Effect.succeed(saved),
        saveDeployedRelease: (input: SaveDeployedReleaseInput) => {
            saves.push(input)
            saved = {
                key: DEPLOYED_RELEASE_KEY,
                releaseVersion: input.releaseVersion,
                servicesJson: [...input.services],
                updatedAt: new Date().toISOString(),
            }
            return Effect.succeed(saved)
        },
    } satisfies UpgradeRepositoryShape
    return {
        repository,
        current: () => row,
        deployed: () => saved,
        saves,
    }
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

function makeServiceDatabase(selected: readonly DbService[] = []) {
    const ensure = vi.fn((_service: DbService) => Effect.void)
    const migrate = vi.fn((_service: DbService) => Effect.void)
    const bootstrap = vi.fn(() =>
        Effect.succeed({ skipped: true, services: selected })
    )
    const platformDatabase = vi.fn(() => Effect.void)
    const serviceDatabase = {
        selected: () => Effect.succeed(selected),
        ensure,
        migrate,
        platformDatabase,
        bootstrap,
        adminDatabaseUrl: () => Effect.succeed(null),
    } satisfies ServiceDatabaseProvisionerShape
    return { serviceDatabase, ensure, migrate, bootstrap, platformDatabase }
}

function makeService(
    options: {
        imageExists?: (ref: string) => boolean
        deployed?: DeployedReleaseRow | null
        selected?: readonly DbService[]
        failProvisionFor?: string
        env?: Record<string, string>
        create?: UpgradeRepositoryShape['create']
        row?: UpgradeRunRow
    } = {}
) {
    const state = makeRepository(options.deployed ?? null, options.row ?? null)
    const repository =
        options.create === undefined
            ? state.repository
            : { ...state.repository, create: options.create }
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
            exists: (ref: string) =>
                Effect.succeed(options.imageExists?.(ref) ?? true),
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
    const provision = vi.fn(
        (
            _managedWeb: boolean | null,
            overrides: TierImageOverrides = {},
            _versions: TierVersionOverrides = {}
        ) => {
            const failing = options.failProvisionFor
            if (failing !== undefined) {
                const targetImage = Object.entries(overrides).find(
                    ([name]) => name === failing
                )?.[1]
                const previousImage = options.deployed?.servicesJson.find(
                    (service) => service.name === failing
                )?.image
                if (
                    targetImage !== undefined &&
                    targetImage !== previousImage
                ) {
                    return Effect.fail(
                        new TierProvisioningFailed({
                            reason: `'${failing}' did not converge`,
                        })
                    )
                }
            }
            return Effect.succeed({
                apiUrl: 'http://svc-bff:3005',
                services: [...TIER],
            })
        }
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
        ...options.env,
    })
    const database = makeServiceDatabase(options.selected)

    const service = new UpgradeCoordinator.live(
        repository,
        nodeConfig,
        env,
        docker,
        orchestrator,
        provisioning,
        platform,
        database.serviceDatabase
    )
    return {
        service,
        provision,
        node: () => node,
        current: state.current,
        deployed: state.deployed,
        saves: state.saves,
        ensure: database.ensure,
        migrate: database.migrate,
        platformDatabase: database.platformDatabase,
    }
}

const run = <A>(effect: Effect.Effect<A, unknown>): Promise<A> =>
    Effect.runPromise(effect)

const bffImage = image('bff')
const images = [bffImage]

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
        expect(plan.images).toEqual([{ ...bffImage, version: '2.0.0' }])
        expect(plan.services).toEqual([
            {
                name: 'bff',
                currentVersion: null,
                targetVersion: '2.0.0',
                image: imageOf('bff', '2.0.0'),
                migration: latestMigrationOf('bff'),
            },
        ])

        const begun = await run(
            service.begin({ planId: plan.planId, backupVerified: true })
        )
        expect(begun.status).toBe('backup_verified')
        expect(begun.operationId).not.toBeNull()
        expect(node().setupState).toBe('upgrade_in_progress')
    })

    it('persists the target services and the previous snapshot in the plan row', async () => {
        const { service, current } = makeService({
            deployed: releaseRow([deployed('health'), deployed('bff')]),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                currentVersion: '1.0.0',
                images: [image('health'), image('bff')],
            })
        )

        const row = current()
        expect(row?.servicesJson?.map((entry) => entry.name)).toEqual([
            'health',
            'bff',
        ])
        expect(row?.previousServicesJson).toEqual([
            deployed('health'),
            deployed('bff'),
        ])
        expect(plan.services.map((entry) => entry.currentVersion)).toEqual([
            '1.0.0',
            '1.0.0',
        ])
    })

    it('prefers the recorded deployed release for plan.currentVersion', async () => {
        const { service, current } = makeService({
            deployed: releaseRow([deployed('health', '1.5.0')], '1.5.0'),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                currentVersion: '9.9.9',
                images: [image('health')],
            })
        )

        expect(plan.currentVersion).toBe('1.5.0')
        expect(current()?.currentVersion).toBe('1.5.0')
    })

    it('plans the full manifest in catalog order', async () => {
        const all = [
            'health',
            'identity',
            'project',
            'fleet',
            'runtime',
            'bff',
        ] as const
        const { service } = makeService({
            deployed: releaseRow(all.map((name) => deployed(name))),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: all.map((name) => image(name)),
            })
        )

        expect(plan.services.map((entry) => entry.name)).toEqual([...all])
        expect(plan.services.map((entry) => entry.currentVersion)).toEqual(
            all.map(() => '1.0.0')
        )
    })

    it('derives plan services from the image map for a row without services_json', async () => {
        const oldRow: UpgradeRunRow = {
            planId: 'upgrade-old',
            operationId: null,
            status: 'planned',
            currentVersion: '1.0.0',
            targetVersion: '2.0.0',
            imageSource: 'registry',
            imagesJson: [
                {
                    key: 'health',
                    ref: imageOf('health', '2.0.0'),
                    version: '2.0.0',
                },
            ],
            servicesJson: null,
            previousServicesJson: null,
            detail: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }
        const { service } = makeService({
            deployed: releaseRow([deployed('health')]),
            create: () => Effect.succeed(oldRow),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: [image('health')],
            })
        )

        expect(plan.services).toEqual([
            {
                name: 'health',
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                image: imageOf('health', '2.0.0'),
                migration: latestMigrationOf('health'),
            },
        ])
    })

    it('merges a partial image map over the deployed snapshot', async () => {
        const {
            service,
            provision,
            current,
            deployed: latest,
        } = makeService({
            deployed: releaseRow([deployed('health'), deployed('bff')]),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                currentVersion: '1.0.0',
                images: [image('health')],
            })
        )

        expect(plan.services.map((entry) => entry.name)).toEqual(['health'])
        expect(plan.services[0]?.currentVersion).toBe('1.0.0')
        expect(current()?.servicesJson?.map((entry) => entry.name)).toEqual([
            'health',
        ])
        expect(current()?.previousServicesJson).toEqual([
            deployed('health'),
            deployed('bff'),
        ])

        const begun = await run(service.begin({ planId: plan.planId }))
        expect(begun.deployedReleaseVersion).toBe('1.0.0')
        expect(begun.deployedServices?.map((entry) => entry.name)).toEqual([
            'health',
            'bff',
        ])

        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(provision).toHaveBeenCalledOnce()
        expect(provision).toHaveBeenCalledWith(
            null,
            {
                health: imageOf('health', '2.0.0'),
                bff: imageOf('bff', '1.0.0'),
            },
            { health: '2.0.0', bff: '1.0.0' }
        )
        expect(latest()?.servicesJson).toEqual([
            deployed('health', '2.0.0'),
            deployed('bff'),
        ])
    })

    it('plans a full no-op as empty services without touching the snapshot', async () => {
        const deployedServices = [deployed('health'), deployed('bff')]
        const {
            service,
            provision,
            current,
            deployed: latest,
        } = makeService({
            deployed: releaseRow(deployedServices),
        })

        const plan = await run(
            service.plan({
                targetVersion: '1.0.0',
                currentVersion: '1.0.0',
                images: [image('health', '1.0.0'), image('bff', '1.0.0')],
            })
        )

        expect(plan.services).toEqual([])
        expect(plan.currentVersion).toBe('1.0.0')
        expect(current()?.previousServicesJson).toEqual(deployedServices)

        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(applied.deployedReleaseVersion).toBe('1.0.0')
        expect(applied.deployedServices).toEqual(deployedServices)
        expect(latest()?.servicesJson).toEqual(deployedServices)
        expect(provision).not.toHaveBeenCalled()
    })

    it('reports the deployed snapshot in an idle status', async () => {
        const { service } = makeService({
            deployed: releaseRow([deployed('health')]),
        })

        const status = await run(service.status())

        expect(status.status).toBe('idle')
        expect(status.deployedReleaseVersion).toBe('1.0.0')
        expect(status.deployedServices).toEqual([deployed('health')])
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
        expect(provision).toHaveBeenCalledWith(
            null,
            {
                bff: imageOf('bff', '2.0.0'),
            },
            { bff: '2.0.0' }
        )
        expect(node().setupState).toBe('setup_done')
        expect(node().upgradedAtVersion).toBe('2.0.0')
        expect(node().deployerVersion).toBe('1.0.0')

        const status = await run(service.status())
        expect(status.status).toBe('succeeded')
        expect(status.deployedReleaseVersion).toBe('2.0.0')
        expect(status.deployedServices).toEqual([
            {
                name: 'bff',
                version: '2.0.0',
                image: imageOf('bff', '2.0.0'),
            },
        ])
    })

    it('skips the orchestrator gate for a service-only plan', async () => {
        const { service, provision } = makeService({
            deployed: releaseRow([deployed('bff')]),
            env: { DEPLOYER_RELEASE_VERSION: '1.0.0' },
        })

        const plan = await run(service.plan({ targetVersion: '2.0.0', images }))
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(applied.detail).not.toContain(
            'UPGRADE_ORCHESTRATOR_VERSION_MISMATCH'
        )
        expect(provision).toHaveBeenCalledOnce()
    })

    it('refuses a downgrade before writing a plan', async () => {
        const { service } = makeService({
            deployed: releaseRow([deployed('health', '2.0.0')]),
        })

        await expect(
            run(
                service.plan({
                    targetVersion: '1.0.0',
                    images: [image('health', '1.0.0')],
                })
            )
        ).rejects.toThrow(/would go from 2.0.0 to 1.0.0/)
    })

    it('records upgrade_failed when a planned image is not present', async () => {
        const { service, provision, ensure, node } = makeService({
            imageExists: () => false,
            selected: ['health'],
        })

        const plan = await run(service.plan({ targetVersion: '2.0.0', images }))
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('failed')
        expect(applied.detail).toContain('UPGRADE_IMAGE_MISSING')
        expect(provision).not.toHaveBeenCalled()
        expect(ensure).not.toHaveBeenCalled()
        expect(node().setupState).toBe('upgrade_failed')
    })

    it('rolls services in catalog order and saves the snapshot after each one', async () => {
        const { service, provision, saves } = makeService({
            deployed: releaseRow([deployed('health'), deployed('bff')]),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: [image('health'), image('bff')],
            })
        )
        const begun = await run(service.begin({ planId: plan.planId }))
        await run(service.apply({ operationId: begun.operationId ?? '' }))

        expect(provision.mock.calls[0]?.slice(1)).toEqual([
            {
                health: imageOf('health', '2.0.0'),
                bff: imageOf('bff', '1.0.0'),
            },
            { health: '2.0.0', bff: '1.0.0' },
        ])
        expect(provision.mock.calls[1]?.slice(1)).toEqual([
            {
                health: imageOf('health', '2.0.0'),
                bff: imageOf('bff', '2.0.0'),
            },
            { health: '2.0.0', bff: '2.0.0' },
        ])
        expect(saves).toHaveLength(3)
        expect(
            saves[0]?.services.find((entry) => entry.name === 'health')
        ).toEqual({
            name: 'health',
            version: '2.0.0',
            image: imageOf('health', '2.0.0'),
        })
        expect(
            saves[1]?.services.find((entry) => entry.name === 'bff')
        ).toEqual({
            name: 'bff',
            version: '2.0.0',
            image: imageOf('bff', '2.0.0'),
        })
    })

    it('exposes the mixed snapshot under the old release after a later service fails', async () => {
        const { service, saves } = makeService({
            deployed: releaseRow([deployed('health'), deployed('bff')]),
            failProvisionFor: 'bff',
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: [image('health'), image('bff')],
            })
        )
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('failed')
        expect(applied.detail).toContain('UPGRADE_TIER_FAILED')
        expect(saves).toHaveLength(1)
        expect(saves[0]?.releaseVersion).toBe('1.0.0')
        expect(applied.deployedReleaseVersion).toBe('1.0.0')
        expect(applied.deployedServices).toEqual([
            deployed('health', '2.0.0'),
            deployed('bff'),
        ])
    })

    it('uses the split flag persisted in the plan, not ambient selection', async () => {
        const splitRow: UpgradeRunRow = {
            planId: 'upgrade-split',
            operationId: null,
            status: 'planned',
            currentVersion: '1.0.0',
            targetVersion: '2.0.0',
            imageSource: 'registry',
            imagesJson: [
                {
                    key: 'health',
                    ref: imageOf('health', '2.0.0'),
                    version: '2.0.0',
                },
            ],
            servicesJson: [
                {
                    name: 'health',
                    version: '2.0.0',
                    image: imageOf('health', '2.0.0'),
                    migration: '001_health',
                    split: true,
                },
            ],
            previousServicesJson: [deployed('health')],
            detail: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }
        const { service, ensure, migrate, provision } = makeService({
            deployed: releaseRow([deployed('health')]),
            selected: [],
            row: splitRow,
        })

        const begun = await run(service.begin({ planId: splitRow.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(ensure).toHaveBeenCalledWith('health')
        expect(migrate).toHaveBeenCalledWith('health')
        expect(provision).toHaveBeenCalledWith(
            null,
            { health: imageOf('health', '2.0.0') },
            { health: '2.0.0' }
        )
    })

    it('keeps the target release per service and the previous one at the end of rollback', async () => {
        const { service, saves } = makeService({
            deployed: releaseRow([deployed('health')]),
        })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: [image('health')],
            })
        )
        const begun = await run(service.begin({ planId: plan.planId }))
        await run(service.apply({ operationId: begun.operationId ?? '' }))

        const afterApply = saves.length
        expect(saves[0]?.releaseVersion).toBe('1.0.0')
        expect(saves[1]?.releaseVersion).toBe('2.0.0')

        const rolledBack = await run(
            service.rollback({ operationId: begun.operationId ?? '' })
        )

        expect(rolledBack.status).toBe('rolled_back')
        expect(saves[afterApply]?.releaseVersion).toBe('2.0.0')
        expect(saves[saves.length - 1]?.releaseVersion).toBe('1.0.0')
    })

    it('pins every scheduled service in each provision call and mirrors it on rollback', async () => {
        const scheduled = [
            'health',
            'identity',
            'project',
            'fleet',
            'runtime',
            'bff',
        ] as const
        const databaseServices = scheduled.filter((name) => name !== 'bff')
        const mapsFor = (
            versionOf: (name: (typeof scheduled)[number]) => string
        ) => ({
            images: Object.fromEntries(
                scheduled.map((name) => [name, imageOf(name, versionOf(name))])
            ),
            versions: Object.fromEntries(
                scheduled.map((name) => [name, versionOf(name)])
            ),
        })
        const { service, provision, ensure, migrate, platformDatabase } =
            makeService({
                deployed: releaseRow(scheduled.map((name) => deployed(name))),
            })

        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: scheduled.map((name) => image(name)),
            })
        )
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(platformDatabase).toHaveBeenCalledTimes(1)
        expect(ensure.mock.calls.map(([name]) => name)).toEqual([
            ...databaseServices,
        ])
        expect(migrate.mock.calls.map(([name]) => name)).toEqual([
            ...databaseServices,
        ])
        expect(provision.mock.calls).toHaveLength(scheduled.length)
        for (let index = 0; index < scheduled.length; index += 1) {
            const rolled = scheduled.slice(0, index + 1)
            const expected = mapsFor((name) =>
                rolled.includes(name) ? '2.0.0' : '1.0.0'
            )
            expect(provision.mock.calls[index]?.slice(1)).toEqual([
                expected.images,
                expected.versions,
            ])
        }

        const afterApply = provision.mock.calls.length
        const rolledBack = await run(
            service.rollback({ operationId: begun.operationId ?? '' })
        )

        expect(rolledBack.status).toBe('rolled_back')
        expect(provision.mock.calls).toHaveLength(afterApply + scheduled.length)
        for (let index = 0; index < scheduled.length; index += 1) {
            const restored = scheduled.slice(0, index + 1)
            const expected = mapsFor((name) =>
                restored.includes(name) ? '1.0.0' : '2.0.0'
            )
            expect(provision.mock.calls[afterApply + index]?.slice(1)).toEqual([
                expected.images,
                expected.versions,
            ])
        }
    })

    it('rolls back to the previous snapshot without reversing migrations', async () => {
        const rollbackRow: UpgradeRunRow = {
            planId: 'upgrade-rollback',
            operationId: null,
            status: 'planned',
            currentVersion: '1.0.0',
            targetVersion: '2.0.0',
            imageSource: 'registry',
            imagesJson: [
                {
                    key: 'health',
                    ref: imageOf('health', '2.0.0'),
                    version: '2.0.0',
                },
            ],
            servicesJson: [
                {
                    name: 'health',
                    version: '2.0.0',
                    image: imageOf('health', '2.0.0'),
                    migration: '001_health',
                    split: true,
                },
            ],
            previousServicesJson: [deployed('health')],
            detail: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }
        const {
            service,
            provision,
            ensure,
            migrate,
            platformDatabase,
            saves,
        } = makeService({
            deployed: releaseRow([deployed('health', '2.0.0')], '2.0.0'),
            selected: [],
            row: rollbackRow,
        })

        const begun = await run(service.begin({ planId: rollbackRow.planId }))
        const rolledBack = await run(
            service.rollback({ operationId: begun.operationId ?? '' })
        )

        expect(rolledBack.status).toBe('rolled_back')
        expect(rolledBack.detail).toContain(
            'DB migrations are forward-only and were not reversed.'
        )
        expect(provision).toHaveBeenCalledWith(
            null,
            {
                health: imageOf('health', '1.0.0'),
            },
            { health: '1.0.0' }
        )
        expect(ensure).toHaveBeenCalledWith('health')
        expect(migrate).not.toHaveBeenCalled()
        expect(platformDatabase).toHaveBeenCalledTimes(1)
        expect(saves[0]?.services).toContainEqual(deployed('health'))
        expect(rolledBack.deployedServices).toContainEqual(deployed('health'))
    })

    it('always provisions platform_db during apply', async () => {
        const { service, platformDatabase } = makeService({
            deployed: releaseRow([deployed('health')]),
        })
        const plan = await run(
            service.plan({
                targetVersion: '2.0.0',
                images: [image('health')],
            })
        )
        const begun = await run(service.begin({ planId: plan.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(platformDatabase).toHaveBeenCalledTimes(1)
    })

    it('provisions platform_db even with legacy shared mode variables', async () => {
        const keys = ['PLATFORM_DB_MODE', 'SERVICE_DB_MODE'] as const
        const previous = new Map<string, string | undefined>()
        for (const key of keys) previous.set(key, process.env[key])
        try {
            for (const vars of [
                { PLATFORM_DB_MODE: undefined, SERVICE_DB_MODE: undefined },
                { PLATFORM_DB_MODE: 'shared', SERVICE_DB_MODE: 'shared' },
            ] as const) {
                for (const key of keys) {
                    const value = vars[key]
                    if (value === undefined)
                        Reflect.deleteProperty(process.env, key)
                    else process.env[key] = value
                }
                const { service, platformDatabase } = makeService({
                    deployed: releaseRow([deployed('health')]),
                })
                const plan = await run(
                    service.plan({
                        targetVersion: '2.0.0',
                        images: [image('health')],
                    })
                )
                const begun = await run(
                    service.begin({ planId: plan.planId })
                )
                const applied = await run(
                    service.apply({ operationId: begun.operationId ?? '' })
                )
                expect(applied.status).toBe('succeeded')
                expect(platformDatabase).toHaveBeenCalledTimes(1)
            }
        } finally {
            for (const [key, value] of previous) {
                if (value === undefined)
                    Reflect.deleteProperty(process.env, key)
                else process.env[key] = value
            }
        }
    })

    it('falls back to every database service when a plan row lacks split flags', async () => {
        const legacyRow: UpgradeRunRow = {
            planId: 'upgrade-legacy-split',
            operationId: null,
            status: 'planned',
            currentVersion: '1.0.0',
            targetVersion: '2.0.0',
            imageSource: 'registry',
            imagesJson: [
                {
                    key: 'health',
                    ref: imageOf('health', '2.0.0'),
                    version: '2.0.0',
                },
            ],
            servicesJson: [
                {
                    name: 'health',
                    version: '2.0.0',
                    image: imageOf('health', '2.0.0'),
                    migration: latestMigrationOf('health'),
                },
            ],
            previousServicesJson: [deployed('health')],
            detail: null,
            createdAt: new Date().toISOString(),
            updatedAt: new Date().toISOString(),
        }
        const { service, ensure, migrate, platformDatabase } = makeService({
            deployed: releaseRow([deployed('health')]),
            selected: [],
            row: legacyRow,
        })

        const begun = await run(service.begin({ planId: legacyRow.planId }))
        const applied = await run(
            service.apply({ operationId: begun.operationId ?? '' })
        )

        expect(applied.status).toBe('succeeded')
        expect(ensure).toHaveBeenCalledWith('health')
        expect(migrate).toHaveBeenCalledWith('health')
        expect(platformDatabase).toHaveBeenCalledTimes(1)
    })

    it('rejects an unknown plan', async () => {
        const { service } = makeService()
        await expect(
            run(service.begin({ planId: 'upgrade-missing' }))
        ).rejects.toThrow(/No upgrade plan/)
    })
})
