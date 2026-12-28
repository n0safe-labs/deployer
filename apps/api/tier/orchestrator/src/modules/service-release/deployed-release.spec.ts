import { describe, expect, it } from 'vitest'

import {
    PLATFORM_IMAGE_KEYS,
    PLATFORM_SERVICE_CATALOG,
    PLATFORM_SERVICE_ROLLOUT,
    type PlatformServiceName,
} from '@deployer/release'

import {
    deployedEnvSeed,
    isNoOpTarget,
    mergeDeployedService,
    planServiceTargets,
    seedDeployedRelease,
    type DeployedReleaseState,
    type DeployedService,
    type PlanServiceTargetsInput,
    type ReleaseImage,
    type ServiceTarget,
} from './deployed-release'

const imagesAt = (version = '1.0.0'): ReleaseImage[] =>
    PLATFORM_SERVICE_CATALOG.map((entry) => ({
        key: entry.imageKey,
        ref: `registry/${entry.name}:${version}`,
    }))

const deployedAt = (version = '1.0.0'): DeployedService[] =>
    PLATFORM_SERVICE_CATALOG.map((entry) => ({
        name: entry.name,
        version,
        image: `registry/${entry.name}:${version}`,
    }))

const deployedState = (version = '1.0.0'): DeployedReleaseState => ({
    releaseVersion: version,
    services: deployedAt(version),
})

const input = (
    overrides: Partial<PlanServiceTargetsInput> = {}
): PlanServiceTargetsInput => ({
    targetVersion: '2.0.0',
    images: [],
    deployed: { releaseVersion: null, services: [] },
    envImages: {},
    splitServices: new Set<PlatformServiceName>(),
    hasMigrations: () => true,
    migrationFor: () => null,
    ...overrides,
})

const planned = (overrides: Partial<PlanServiceTargetsInput> = {}) => {
    const result = planServiceTargets(input(overrides))
    if (!result.ok) throw new Error(result.reason)
    return result
}

describe('planServiceTargets', () => {
    it('targets supplied images in catalog rollout order', () => {
        const result = planned({ images: [...imagesAt()].reverse() })

        expect(result.services.map((service) => service.name)).toEqual([
            ...PLATFORM_SERVICE_ROLLOUT,
        ])
        expect(result.releaseVersion).toBe('2.0.0')
    })

    it('runs a migration only for a database service split onto its own database', () => {
        const result = planned({
            images: imagesAt(),
            splitServices: new Set<PlatformServiceName>(['health']),
            migrationFor: (service) =>
                service === 'health' ? '0001_health' : null,
        })

        const byName = new Map(
            result.services.map((service) => [service.name, service])
        )
        expect(byName.get('health')?.migration).toBe('0001_health')
        expect(byName.get('identity')?.migration).toBeNull()
        expect(byName.get('bff')?.migration).toBeNull()
    })

    it('plans without migrations when no service is selected for split', () => {
        const result = planned({
            images: [
                { key: 'health', ref: 'registry/health:2' },
                { key: 'identity', ref: 'registry/identity:2' },
            ],
        })

        expect(result.services.map((service) => service.migration)).toEqual([
            null,
            null,
        ])
    })

    it('refuses a split service with no committed migrations', () => {
        const result = planServiceTargets(
            input({
                images: [{ key: 'health', ref: 'registry/health:2' }],
                splitServices: new Set<PlatformServiceName>(['health']),
                hasMigrations: () => false,
            })
        )

        expect(result).toMatchObject({
            ok: false,
            code: 'UPGRADE_SERVICE_MIGRATION_MISSING',
        })
        if (result.ok) return
        expect(result.reason).toContain('health')
    })

    it('skips a service neither supplied nor deployed and still succeeds', () => {
        expect(planServiceTargets(input())).toEqual({
            ok: true,
            services: [],
            previous: [],
            releaseVersion: '2.0.0',
        })
    })

    it('seeds a no-supplied-image plan from deployed images in catalog order', () => {
        const result = planned({
            deployed: {
                releaseVersion: '1.0.0',
                services: [
                    {
                        name: 'orchestrator',
                        version: '1.0.0',
                        image: 'registry/orchestrator:1',
                    },
                    {
                        name: 'bff',
                        version: '1.0.0',
                        image: 'registry/bff:1',
                    },
                ],
            },
        })

        expect(result.services).toMatchObject([
            {
                name: 'bff',
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                image: 'registry/bff:1',
            },
            {
                name: 'orchestrator',
                currentVersion: '1.0.0',
                targetVersion: '2.0.0',
                image: 'registry/orchestrator:1',
            },
        ])
    })

    it('seeds a no-supplied-image plan from environment images too', () => {
        const result = planned({
            envImages: { health: 'registry/health:env' },
        })

        expect(result.services).toMatchObject([
            {
                name: 'health',
                currentVersion: null,
                targetVersion: '2.0.0',
                image: 'registry/health:env',
            },
        ])
    })

    it('refuses an unknown image key, including a service-name typo', () => {
        expect(
            planServiceTargets(
                input({ images: [{ key: 'healt', ref: 'registry/healt:1' }] })
            )
        ).toMatchObject({ ok: false, code: 'UPGRADE_IMAGE_UNKNOWN' })
    })

    it('refuses a duplicate image key', () => {
        expect(
            planServiceTargets(
                input({
                    images: [
                        { key: 'health', ref: 'registry/health:1' },
                        { key: 'health', ref: 'registry/health:2' },
                    ],
                })
            )
        ).toMatchObject({ ok: false, code: 'UPGRADE_IMAGE_DUPLICATE' })
    })

    it('refuses a blank image reference and names its key', () => {
        const result = planServiceTargets(
            input({ images: [{ key: 'health', ref: '   ' }] })
        )

        expect(result).toMatchObject({
            ok: false,
            code: 'UPGRADE_IMAGE_MISSING',
        })
        if (result.ok) return
        expect(result.reason).toContain('health')
    })

    it('takes a service version from its image and inherits the plan version otherwise', () => {
        const result = planned({
            targetVersion: '1.5.0',
            images: [
                { key: 'health', ref: 'registry/health:2', version: ' 1.9.0 ' },
                { key: 'identity', ref: 'registry/identity:2' },
            ],
        })

        expect(result.services).toMatchObject([
            { name: 'health', targetVersion: '1.9.0' },
            { name: 'identity', targetVersion: '1.5.0' },
        ])
    })

    it('merges one supplied service over the deployed snapshot and leaves the rest out', () => {
        const result = planned({
            images: [
                {
                    key: 'health',
                    ref: 'registry/health:2',
                    version: '2.0.0',
                },
            ],
            deployed: deployedState('1.0.0'),
        })

        expect(result.services).toHaveLength(1)
        expect(result.services[0]).toMatchObject({
            name: 'health',
            currentVersion: '1.0.0',
            currentImage: 'registry/health:1.0.0',
            targetVersion: '2.0.0',
            image: 'registry/health:2',
        })
        expect(result.previous.map((service) => service.name)).toEqual([
            ...PLATFORM_SERVICE_ROLLOUT,
        ])
    })

    it('returns no targets when a full manifest changes nothing', () => {
        const result = planned({
            images: imagesAt('2.0.0'),
            deployed: deployedState('2.0.0'),
        })

        expect(result.services).toEqual([])
        expect(result.previous).toHaveLength(PLATFORM_SERVICE_ROLLOUT.length)
    })

    it('plans only the entries that change in a full manifest', () => {
        const images = imagesAt('2.0.0').map((image) =>
            image.key === 'health'
                ? {
                      key: image.key,
                      ref: 'registry/health:1.0.0',
                      version: '1.0.0',
                  }
                : { ...image, version: '2.0.0' }
        )
        const result = planned({
            images,
            deployed: deployedState('1.0.0'),
        })

        expect(result.services.map((service) => service.name)).toEqual(
            PLATFORM_SERVICE_ROLLOUT.filter((name) => name !== 'health')
        )
    })

    it('accepts the full platform image manifest and ignores non-service keys', () => {
        const images: ReleaseImage[] = PLATFORM_IMAGE_KEYS.map((key) => {
            const service = PLATFORM_SERVICE_CATALOG.find(
                (entry) => entry.imageKey === key
            )
            if (service === undefined)
                return {
                    key,
                    ref: `registry/${key}:2`,
                    version: '2.0.0',
                }
            if (service.name === 'health')
                return {
                    key,
                    ref: 'registry/health:1.0.0',
                    version: '1.0.0',
                }
            return {
                key,
                ref: `registry/${service.name}:2`,
                version: '2.0.0',
            }
        })
        const result = planned({
            images,
            deployed: deployedState('1.0.0'),
        })

        expect(result.services.map((service) => service.name)).toEqual(
            PLATFORM_SERVICE_ROLLOUT.filter((name) => name !== 'health')
        )
    })

    it('refuses a partial downgrade and never touches an unmentioned service', () => {
        const result = planServiceTargets(
            input({
                targetVersion: '2.0.0',
                images: [
                    {
                        key: 'identity',
                        ref: 'registry/identity:1',
                        version: '1.0.0',
                    },
                ],
                deployed: {
                    releaseVersion: '2.0.0',
                    services: [
                        {
                            name: 'health',
                            version: '2.0.0',
                            image: 'registry/health:2',
                        },
                        {
                            name: 'identity',
                            version: '2.0.0',
                            image: 'registry/identity:2',
                        },
                    ],
                },
            })
        )

        expect(result).toMatchObject({
            ok: false,
            code: 'UPGRADE_VERSION_DOWNGRADE',
        })
        if (result.ok) return
        expect(result.reason).toContain('identity')
        expect(result.reason).toContain('2.0.0')
        expect(result.reason).toContain('1.0.0')
    })

    it('refuses a target that is not semver and names the service and value', () => {
        const result = planServiceTargets(
            input({
                targetVersion: 'not-semver',
                images: [{ key: 'health', ref: 'registry/health:1' }],
            })
        )

        expect(result).toMatchObject({
            ok: false,
            code: 'UPGRADE_VERSION_INVALID',
        })
        if (result.ok) return
        expect(result.reason).toContain('health')
        expect(result.reason).toContain('not-semver')
    })

    it('returns the whole deployed set as the rollback snapshot in catalog order', () => {
        const deployed: DeployedService[] = [
            { name: 'bff', version: '1.0.0', image: 'registry/bff:1' },
            { name: 'health', version: '1.0.0', image: 'registry/health:1' },
            {
                name: 'identity',
                version: '1.0.0',
                image: 'registry/identity:1',
            },
        ]
        const result = planned({
            images: [{ key: 'health', ref: 'registry/health:2' }],
            deployed: { releaseVersion: '1.0.0', services: deployed },
        })

        expect(result.services).toHaveLength(1)
        expect(result.previous.map((service) => service.name)).toEqual([
            'health',
            'identity',
            'bff',
        ])
    })
})

describe('seedDeployedRelease', () => {
    it('includes only services with both a version and an image', () => {
        const state = seedDeployedRelease({
            releaseVersion: null,
            versions: { health: '1.1.0', identity: '' },
            images: { health: 'registry/health:1' },
            fallbackVersion: null,
        })

        expect(state.releaseVersion).toBeNull()
        expect(state.services).toEqual([
            { name: 'health', version: '1.1.0', image: 'registry/health:1' },
        ])
    })

    it('falls back to the release version when a service has none', () => {
        const state = seedDeployedRelease({
            releaseVersion: '2.0.0',
            versions: {},
            images: { health: 'registry/health:2' },
        })

        expect(state.services).toEqual([
            { name: 'health', version: '2.0.0', image: 'registry/health:2' },
        ])
    })
})

describe('deployedEnvSeed', () => {
    const keys = [
        'DEPLOYER_RELEASE_VERSION',
        'DEPLOYER_VERSION',
        'DEPLOYER_SVC_HEALTH_VERSION',
        'DEPLOYER_SVC_HEALTH_IMAGE',
        'DEPLOYER_SVC_IDENTITY_IMAGE',
        'DEPLOYER_SVC_JOBS_IMAGE',
        'DEPLOYER_SVC_JOBS_VERSION',
        'DEPLOYER_SVC_AGENT_IMAGE',
        'DEPLOYER_SVC_AGENT_VERSION',
        'DEPLOYER_WORKER_EXECUTION_IMAGE',
        'DEPLOYER_WORKER_EXECUTION_VERSION',
        'DEPLOYER_WORKER_DELIVERY_IMAGE',
        'DEPLOYER_WORKER_DELIVERY_VERSION',
        'DEPLOYER_WORKER_MAINTENANCE_IMAGE',
        'DEPLOYER_WORKER_MAINTENANCE_VERSION',
        'DEPLOYER_WORKER_RECONCILIATION_IMAGE',
        'DEPLOYER_WORKER_RECONCILIATION_VERSION',
        'DEPLOYER_BFF_IMAGE',
    ] as const

    const withEnv = (
        values: Partial<Record<(typeof keys)[number], string>>,
        run: () => void
    ) => {
        const saved = new Map(
            keys.map((key) => [key, process.env[key]] as const)
        )
        try {
            for (const key of keys) Reflect.deleteProperty(process.env, key)
            for (const [key, value] of Object.entries(values)) {
                process.env[key] = value
            }
            run()
        } finally {
            for (const [key, value] of saved) {
                if (value === undefined)
                    Reflect.deleteProperty(process.env, key)
                else process.env[key] = value
            }
        }
    }

    it('reads the exact per-service version and image variables', () => {
        withEnv(
            {
                DEPLOYER_RELEASE_VERSION: '3.0.0',
                DEPLOYER_SVC_HEALTH_VERSION: '3.1.0',
                DEPLOYER_SVC_HEALTH_IMAGE: 'registry/health:3',
                DEPLOYER_SVC_IDENTITY_IMAGE: 'registry/identity:3',
                DEPLOYER_WORKER_EXECUTION_IMAGE: 'registry/execution-worker:3',
                DEPLOYER_WORKER_EXECUTION_VERSION: '3.1.0',
                DEPLOYER_BFF_IMAGE: 'registry/bff:3',
            },
            () => {
                const state = deployedEnvSeed()
                expect(state.releaseVersion).toBe('3.0.0')
                expect(state.services).toEqual([
                    {
                        name: 'health',
                        version: '3.1.0',
                        image: 'registry/health:3',
                    },
                    {
                        name: 'identity',
                        version: '3.0.0',
                        image: 'registry/identity:3',
                    },
                    {
                        name: 'execution-worker',
                        version: '3.1.0',
                        image: 'registry/execution-worker:3',
                    },
                    {
                        name: 'bff',
                        version: '3.0.0',
                        image: 'registry/bff:3',
                    },
                ])
            }
        )
    })

    it('falls back to DEPLOYER_VERSION when no release version is set', () => {
        withEnv(
            {
                DEPLOYER_VERSION: '4.0.0',
                DEPLOYER_SVC_HEALTH_IMAGE: 'registry/health:4',
            },
            () => {
                expect(deployedEnvSeed()).toEqual({
                    releaseVersion: '4.0.0',
                    services: [
                        {
                            name: 'health',
                            version: '4.0.0',
                            image: 'registry/health:4',
                        },
                    ],
                })
            }
        )
    })
})

describe('mergeDeployedService', () => {
    it('replaces or inserts one service without duplicates, in catalog order', () => {
        const current: DeployedReleaseState = {
            releaseVersion: '1.0.0',
            services: [
                { name: 'bff', version: '1.0.0', image: 'registry/bff:1' },
                {
                    name: 'health',
                    version: '1.0.0',
                    image: 'registry/health:1',
                },
            ],
        }
        const merged = mergeDeployedService(current, {
            name: 'identity',
            version: '1.0.0',
            image: 'registry/identity:1',
        })
        expect(merged.services.map((service) => service.name)).toEqual([
            'health',
            'identity',
            'bff',
        ])
        expect(merged.releaseVersion).toBe('1.0.0')

        const replaced = mergeDeployedService(merged, {
            name: 'health',
            version: '1.1.0',
            image: 'registry/health:1.1',
        })
        expect(
            replaced.services.filter((service) => service.name === 'health')
        ).toHaveLength(1)
        expect(replaced.services[0]).toEqual({
            name: 'health',
            version: '1.1.0',
            image: 'registry/health:1.1',
        })
    })
})

describe('isNoOpTarget', () => {
    const target = (overrides: Partial<ServiceTarget> = {}): ServiceTarget => ({
        name: 'health',
        currentVersion: '2.0.0',
        currentImage: 'registry/health:2',
        targetVersion: '2.0.0',
        image: 'registry/health:2',
        migration: null,
        ...overrides,
    })

    it('is a no-op when version and image already match', () => {
        expect(isNoOpTarget(target())).toBe(true)
    })

    it('rolls a rebuilt image even at the same version', () => {
        expect(isNoOpTarget(target({ image: 'registry/health:rebuilt' }))).toBe(
            false
        )
    })

    it('rolls when the version moved even if the image is unchanged', () => {
        expect(isNoOpTarget(target({ targetVersion: '2.1.0' }))).toBe(false)
    })

    it('rolls when nothing is deployed yet', () => {
        expect(
            isNoOpTarget(target({ currentVersion: null, currentImage: null }))
        ).toBe(false)
    })
})
