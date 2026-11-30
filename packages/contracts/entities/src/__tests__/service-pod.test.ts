import { describe, expect, it } from 'vitest'

import {
    SERVICE_CONFIG_FILE_MAX_BYTES,
    SERVICE_MAX_SIDECARS,
    serviceConfigFileSchema,
    serviceConfigFilesInputSchema,
    serviceConfigFilesSchema,
    servicePodIssues,
    serviceSchema,
    serviceSidecarSchema,
    serviceSidecarsInputSchema,
    serviceSidecarsSchema,
} from '@/entities/service.schema'

const baseService = {
    id: '11111111-1111-4111-8111-111111111111',
    projectId: '22222222-2222-4222-8222-222222222222',
    name: 'redis',
    description: null,
    type: 'application',
    providerId: 'container-registry' as const,
    providerConfig: {
        sourceUrl: 'https://github.com/affluences/redis',
        branch: 'main',
        rootPath: '/',
        buildContext: '.',
        image: 'redis:7-alpine',
        autoSyncEnabled: true,
        webhookEnabled: true,
        authSecretRef: 'secret://registry',
        watchPaths: [],
    },
    builderId: 'compose' as const,
    builderConfig: {
        strategy: 'rolling',
        networkMode: 'overlay',
        gracefulShutdownSeconds: 30,
        appName: 'redis-pod',
        profiles: [],
    },
    port: 6379,
    environmentVariables: null,
    resourceLimits: null,
    healthCheckPath: '/health',
    healthCheckInterval: 15,
    healthCheckTimeout: 5,
    healthCheckRetries: 3,
    deploymentRetention: null,
    traefikConfig: null,
    customDomains: null,
    isActive: true,
    metadata: null,
    network: null,
    implementsContract: null,
    preview: null,
    parentId: null,
    parentPath: null,
    depth: 0,
    createdAt: '2026-11-30T10:00:00Z',
    updatedAt: '2026-11-30T10:00:00Z',
}

const sidecar = {
    name: 'redis-exporter',
    image: 'oliver006/redis_exporter:v1.62.0',
    command: ['/redis_exporter'],
    env: { REDIS_ADDR: 'redis://127.0.0.1:6379' },
    envSecretKeys: ['REDIS_PASSWORD'],
    cpu: '0.25',
    memory: '128m',
    ports: [9121],
    readOnlyRoot: true,
}

const configFile = {
    name: 'redis.conf',
    target: '/etc/redis/redis.conf',
    content: 'maxmemory 256mb\nappendonly yes\n',
    readOnly: true,
}

describe('service pod schema', () => {
    it('accepts the redis + exporter pod with config-file mounts on the service', () => {
        const parsed = serviceSchema.safeParse({
            ...baseService,
            sidecars: [sidecar],
            configFiles: [configFile],
        })
        expect(parsed.success).toBe(true)
    })

    it('rejects sidecar names that are not DNS labels or omit the image', () => {
        expect(
            serviceSidecarSchema.safeParse({
                ...sidecar,
                name: 'Redis_Exporter',
            }).success
        ).toBe(false)
        expect(
            serviceSidecarSchema.safeParse({ ...sidecar, image: '' }).success
        ).toBe(false)
    })

    it('rejects duplicate sidecar names, the reserved primary name and duplicate targets', () => {
        const issues = servicePodIssues({
            sidecars: [sidecar, { ...sidecar }],
            configFiles: [configFile, { ...configFile }],
        })
        expect(
            issues
                .filter((issue) => issue.field === 'sidecars')
                .map((issue) => issue.message)
        ).toContain("sidecar name 'redis-exporter' is used twice")
        expect(
            issues
                .filter((issue) => issue.field === 'configFiles')
                .map((issue) => issue.message)
        ).toContain("mount target '/etc/redis/redis.conf' is used twice")
        expect(
            servicePodIssues({
                sidecars: [{ ...sidecar, name: 'primary' }],
            })[0]?.message
        ).toContain('reserved')
    })

    it('rejects relative mount targets, traversal and oversized content', () => {
        expect(
            serviceConfigFileSchema.safeParse({
                ...configFile,
                target: 'etc/redis.conf',
            }).success
        ).toBe(false)
        expect(
            serviceConfigFileSchema.safeParse({
                ...configFile,
                target: '/etc/../secret',
            }).success
        ).toBe(false)
        expect(
            serviceConfigFileSchema.safeParse({
                ...configFile,
                content: 'x'.repeat(SERVICE_CONFIG_FILE_MAX_BYTES + 1),
            }).success
        ).toBe(false)
    })

    it('validates the stored arrays as a whole', () => {
        expect(serviceSidecarsSchema.safeParse([sidecar]).success).toBe(true)
        expect(serviceConfigFilesSchema.safeParse([configFile]).success).toBe(
            true
        )
    })

    it('bounds the write-side sidecar list', () => {
        const many = Array.from(
            { length: SERVICE_MAX_SIDECARS + 1 },
            (_, i) => ({
                ...sidecar,
                name: `sidecar-${String(i)}`,
            })
        )
        expect(
            serviceSidecarsInputSchema.safeParse(
                many.slice(0, SERVICE_MAX_SIDECARS)
            ).success
        ).toBe(true)
        expect(serviceSidecarsInputSchema.safeParse(many).success).toBe(false)
    })

    it('applies the cross-entry rules on the write-side lists', () => {
        const duplicateNames = serviceSidecarsInputSchema.safeParse([
            sidecar,
            { ...sidecar },
        ])
        expect(duplicateNames.success).toBe(false)
        expect(
            duplicateNames.error?.issues.map((issue) => issue.message)
        ).toContain("sidecar name 'redis-exporter' is used twice")

        const reserved = serviceSidecarsInputSchema.safeParse([
            { ...sidecar, name: 'primary' },
        ])
        expect(reserved.success).toBe(false)

        const duplicateTargets = serviceConfigFilesInputSchema.safeParse([
            configFile,
            { ...configFile, name: 'redis-copy.conf' },
        ])
        expect(duplicateTargets.success).toBe(false)
    })
})
