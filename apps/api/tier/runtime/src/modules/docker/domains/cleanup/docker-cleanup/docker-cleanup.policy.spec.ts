import { describe, expect, it } from 'vitest'

import {
    dockerCleanupPolicySchema,
    type DockerCleanupPolicy,
} from '@deployer/runtime-contracts/modules/docker/cleanup'

import {
    evaluateCleanupTrigger,
    normalizeCleanupPolicy,
    planDockerCleanup,
    type CleanupContainer,
    type CleanupImage,
    type CleanupNetwork,
    type CleanupProtectedResources,
    type CleanupVolume,
} from './docker-cleanup.policy'

const NOW = new Date('2026-12-07T12:00:00.000Z')
const OLD = new Date('2026-11-01T12:00:00.000Z')

const policy = (
    overrides: Partial<DockerCleanupPolicy> = {}
): DockerCleanupPolicy =>
    dockerCleanupPolicySchema.parse({
        enabled: true,
        diskThresholdPercent: 80,
        minAgeHours: 1,
        danglingImagesOnly: false,
        ...overrides,
    })

const container = (
    overrides: Partial<CleanupContainer> & Pick<CleanupContainer, 'id'>
): CleanupContainer => ({
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    image: overrides.image ?? 'deployer/app:latest',
    imageId: overrides.imageId ?? 'sha256:image',
    state: overrides.state ?? 'exited',
    createdAt: overrides.createdAt ?? OLD,
    labels: overrides.labels ?? {},
    volumeNames: overrides.volumeNames ?? [],
})

const image = (
    overrides: Partial<CleanupImage> & Pick<CleanupImage, 'id'>
): CleanupImage => ({
    id: overrides.id,
    tags: overrides.tags ?? [],
    digests: overrides.digests ?? [],
    createdAt: overrides.createdAt ?? OLD,
    sizeBytes: overrides.sizeBytes ?? 100,
})

const volume = (
    overrides: Partial<CleanupVolume> & Pick<CleanupVolume, 'name'>
): CleanupVolume => ({
    name: overrides.name,
    driver: overrides.driver ?? 'local',
    createdAt: overrides.createdAt ?? OLD,
    labels: overrides.labels ?? {},
    usageBytes: overrides.usageBytes ?? 10,
})

const network = (
    overrides: Partial<CleanupNetwork> & Pick<CleanupNetwork, 'id'>
): CleanupNetwork => ({
    id: overrides.id,
    name: overrides.name ?? overrides.id,
    driver: overrides.driver ?? 'bridge',
    scope: overrides.scope ?? 'local',
    createdAt: overrides.createdAt ?? OLD,
    labels: overrides.labels ?? {},
    containerIds: overrides.containerIds ?? [],
})

const protectedResources: CleanupProtectedResources = {
    imageReferences: ['deployer/app:latest', 'sha256:managed-db-image'],
    deploymentIds: ['dep-latest'],
    containerNames: [],
    containerNamePrefixes: ['db-'],
    volumeNames: ['vol-managed'],
    networkNames: [],
}

describe('evaluateCleanupTrigger', () => {
    const disk = {
        totalBytes: 100,
        usedBytes: 90,
        freeBytes: 10,
        usedPercent: 90,
    }

    it('never runs a disabled policy, even for a manual trigger', () => {
        expect(
            evaluateCleanupTrigger({
                policy: policy({ enabled: false, diskThresholdPercent: 80 }),
                disk,
                trigger: 'manual',
            })
        ).toEqual({ shouldRun: false, reason: 'policy-disabled' })
    })

    it('runs a scheduled sweep at or above the percent threshold', () => {
        expect(
            evaluateCleanupTrigger({
                policy: policy({ diskThresholdPercent: 90 }),
                disk,
                trigger: 'scheduled',
            })
        ).toEqual({ shouldRun: true, reason: null })
        expect(
            evaluateCleanupTrigger({
                policy: policy({ diskThresholdPercent: 91 }),
                disk,
                trigger: 'scheduled',
            })
        ).toEqual({ shouldRun: false, reason: 'below-threshold' })
    })

    it('honours the minimum-free-bytes trigger', () => {
        expect(
            evaluateCleanupTrigger({
                policy: policy({
                    diskThresholdPercent: null,
                    minFreeBytes: 20,
                }),
                disk,
                trigger: 'scheduled',
            })
        ).toEqual({ shouldRun: true, reason: null })
        expect(
            evaluateCleanupTrigger({
                policy: policy({
                    diskThresholdPercent: null,
                    minFreeBytes: 5,
                }),
                disk,
                trigger: 'scheduled',
            })
        ).toEqual({ shouldRun: false, reason: 'below-threshold' })
    })

    it('a manual trigger bypasses only the threshold', () => {
        expect(
            evaluateCleanupTrigger({
                policy: policy({ diskThresholdPercent: 99 }),
                disk,
                trigger: 'manual',
            })
        ).toEqual({ shouldRun: true, reason: null })
    })

    it('waits for a disk reading instead of guessing on a scheduled run', () => {
        expect(
            evaluateCleanupTrigger({
                policy: policy(),
                disk: null,
                trigger: 'scheduled',
            })
        ).toEqual({ shouldRun: false, reason: 'disk-unavailable' })
    })

    it('falls back to the disabled default for an invalid stored policy', () => {
        expect(normalizeCleanupPolicy({ enabled: true })).toMatchObject({
            enabled: false,
        })
        expect(
            normalizeCleanupPolicy({
                enabled: true,
                diskThresholdPercent: 500,
            })
        ).toMatchObject({ enabled: false })
    })

    it('rejects out-of-bounds and contradictory policies', () => {
        expect(
            dockerCleanupPolicySchema.safeParse({
                enabled: true,
            }).success
        ).toBe(false)
        expect(
            dockerCleanupPolicySchema.safeParse({
                enabled: true,
                diskThresholdPercent: 101,
            }).success
        ).toBe(false)
        expect(
            dockerCleanupPolicySchema.safeParse({
                enabled: true,
                diskThresholdPercent: 80,
                intervalSeconds: 59,
            }).success
        ).toBe(false)
        expect(
            dockerCleanupPolicySchema.safeParse({
                enabled: true,
                diskThresholdPercent: 80,
                scopes: {
                    images: false,
                    stoppedContainers: false,
                    danglingVolumes: false,
                    unusedNetworks: false,
                    builderCache: false,
                },
            }).success
        ).toBe(false)
    })
})

describe('planDockerCleanup', () => {
    it('protects running services, latest deployments, managed databases and exclusions', () => {
        const plan = planDockerCleanup({
            policy: policy({
                exclusions: ['deployer/current', 'keep-me', 'skip-net'],
            }),
            now: NOW,
            containers: [
                container({
                    id: 'c-run',
                    name: 'app-running',
                    image: 'deployer/app:latest',
                    imageId: 'sha256:running',
                    state: 'running',
                    volumeNames: ['vol-mounted'],
                }),
                container({
                    id: 'c-old',
                    name: 'app-old',
                    image: 'deployer/app:old',
                    imageId: 'sha256:old',
                }),
                container({
                    id: 'c-managed',
                    name: 'db-managed.1.task',
                    imageId: 'sha256:managed-db-image',
                    labels: { 'deployer.managed_kind': 'database' },
                }),
                container({
                    id: 'c-latest',
                    name: 'app-latest',
                    imageId: 'sha256:latest',
                    labels: { 'deployer.deployment_id': 'dep-latest' },
                }),
                container({
                    id: 'c-excluded',
                    name: 'keep-me-1',
                    imageId: 'sha256:excluded',
                }),
                container({
                    id: 'c-new',
                    name: 'app-new',
                    imageId: 'sha256:new',
                    createdAt: NOW,
                }),
            ],
            images: [
                image({
                    id: 'sha256:running',
                    tags: ['deployer/app:latest'],
                }),
                image({ id: 'sha256:old', tags: ['deployer/app:old'] }),
                image({
                    id: 'sha256:managed-db-image',
                    tags: ['postgres:16-alpine'],
                }),
                image({
                    id: 'sha256:unused-tag',
                    tags: ['deployer/old-unused:1'],
                }),
                image({ id: 'sha256:dangling' }),
                image({
                    id: 'sha256:current',
                    tags: ['deployer/current:1'],
                }),
                image({ id: 'sha256:new', createdAt: NOW }),
            ],
            volumes: [
                volume({ name: 'vol-mounted' }),
                volume({ name: 'vol-dangling' }),
                volume({ name: 'vol-managed' }),
                volume({ name: 'deployer-db-abc' }),
                volume({ name: 'vol-new', createdAt: NOW }),
                volume({
                    name: 'vol-labeled',
                    labels: { 'deployer.managed': 'true' },
                }),
            ],
            networks: [
                network({ id: 'net-old', name: 'old-unused' }),
                network({
                    id: 'net-used',
                    name: 'used',
                    containerIds: ['c-run'],
                }),
                network({
                    id: 'net-overlay',
                    name: 'overlay-old',
                    driver: 'overlay',
                    scope: 'swarm',
                }),
                network({ id: 'net-bridge', name: 'bridge' }),
                network({ id: 'net-platform', name: 'deployer-platform' }),
                network({ id: 'net-excluded', name: 'skip-net' }),
            ],
            protectedResources,
        })

        expect(plan.containers.map((entry) => entry.id)).toEqual(['c-old'])
        expect(plan.images.map((entry) => entry.id).sort()).toEqual([
            'sha256:dangling',
            'sha256:unused-tag',
        ])
        expect(plan.volumes.map((entry) => entry.name)).toEqual([
            'vol-dangling',
        ])
        expect(plan.networks.map((entry) => entry.name)).toEqual(['old-unused'])
        expect(plan.builderCache).toBe(true)
    })

    it('only prunes untagged images when danglingImagesOnly is set', () => {
        const plan = planDockerCleanup({
            policy: policy({ danglingImagesOnly: true }),
            now: NOW,
            containers: [],
            images: [
                image({ id: 'sha256:tagged', tags: ['registry/app:1'] }),
                image({ id: 'sha256:dangling' }),
            ],
            volumes: [],
            networks: [],
            protectedResources: {
                ...protectedResources,
                imageReferences: [],
                volumeNames: [],
            },
        })

        expect(plan.images.map((entry) => entry.id)).toEqual([
            'sha256:dangling',
        ])
    })

    it('does not plan a scope the policy disabled', () => {
        const plan = planDockerCleanup({
            // Plan is a pure executor; `enabled` only gates the trigger.
            policy: policy({
                enabled: false,
                scopes: {
                    images: false,
                    stoppedContainers: false,
                    danglingVolumes: false,
                    unusedNetworks: false,
                    builderCache: false,
                },
            }),
            now: NOW,
            containers: [container({ id: 'c-old' })],
            images: [image({ id: 'sha256:dangling' })],
            volumes: [volume({ name: 'vol-dangling' })],
            networks: [network({ id: 'net-old' })],
            protectedResources,
        })

        expect(plan).toEqual({
            images: [],
            containers: [],
            volumes: [],
            networks: [],
            builderCache: false,
        })
    })
})
