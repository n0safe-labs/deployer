import { describe, expect, it } from 'vitest'

import { serviceSchema } from '@/entities/service.schema'

describe('service schema validation', () => {
    const baseService = {
        id: '11111111-1111-4111-8111-111111111111',
        projectId: '22222222-2222-4222-8222-222222222222',
        name: 'api',
        description: null,
        type: 'application',
        providerId: 'github' as const,
        providerConfig: {
            sourceUrl: 'https://github.com/acme/repo.git',
            branch: 'main',
            rootPath: '/',
            buildContext: '.',
            dockerfilePath: 'Dockerfile',
            autoSyncEnabled: true,
            webhookEnabled: true,
            authSecretRef: 'secret://github/token',
        },
        builderId: 'kubernetes' as const,
        builderConfig: {
            strategy: 'rolling',
            startCommand: 'bun run start',
            args: [],
            ports: [3000],
            volumeMounts: [],
            secretRefs: [],
            networkMode: 'overlay',
            gracefulShutdownSeconds: 15,
        },
        port: 3000,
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
        createdAt: '2026-03-27T10:00:00Z',
        updatedAt: '2026-03-27T10:00:00Z',
    }

    it('accepts matching providerId/providerConfig and builderId/builderConfig', () => {
        const result = serviceSchema.safeParse(baseService)
        expect(result.success).toBe(true)
    })

    it('rejects mismatched providerConfig for artifact-bundle', () => {
        const result = serviceSchema.safeParse({
            ...baseService,
            providerId: 'artifact-bundle',
            providerConfig: {
                ...baseService.providerConfig,
                image: undefined,
            },
        })

        expect(result.success).toBe(false)
        if (!result.success) {
            expect(
                result.error.issues.some(
                    (issue) => issue.path.join('.') === 'providerConfig'
                )
            ).toBe(true)
        }
    })

    it('rejects mismatched static builderConfig strategy', () => {
        const result = serviceSchema.safeParse({
            ...baseService,
            builderId: 'static',
            builderConfig: {
                ...baseService.builderConfig,
                strategy: 'rolling',
            },
        })

        expect(result.success).toBe(false)
        if (!result.success) {
            expect(
                result.error.issues.some(
                    (issue) => issue.path.join('.') === 'builderConfig'
                )
            ).toBe(true)
        }
    })

    describe('PROJ-048 processes and port mappings', () => {
        const web = { name: 'web', role: 'web', replicas: 2 }
        const worker = {
            name: 'worker',
            role: 'worker',
            command: 'bun consumer',
        }

        it('accepts one primary web process plus a worker with extra ports', () => {
            const result = serviceSchema.safeParse({
                ...baseService,
                processes: [web, worker],
                portMappings: [
                    { name: 'http', containerPort: 3000 },
                    {
                        name: 'metrics',
                        containerPort: 9090,
                        hostPort: 9090,
                        protocol: 'tcp',
                    },
                ],
            })
            expect(result.success).toBe(true)
        })

        it('rejects duplicate process names', () => {
            const result = serviceSchema.safeParse({
                ...baseService,
                processes: [web, { ...worker, name: 'web' }],
            })
            expect(result.success).toBe(false)
            if (!result.success) {
                expect(
                    result.error.issues.some((issue) =>
                        issue.message.includes("'web' is used twice")
                    )
                ).toBe(true)
            }
        })

        it('rejects a declared process list without exactly one primary', () => {
            const none = serviceSchema.safeParse({
                ...baseService,
                processes: [worker],
            })
            const two = serviceSchema.safeParse({
                ...baseService,
                processes: [web, { ...worker, role: 'web' }],
            })
            expect(none.success).toBe(false)
            expect(two.success).toBe(false)
        })

        it('rejects a container port mapped twice for the same protocol', () => {
            const result = serviceSchema.safeParse({
                ...baseService,
                portMappings: [
                    { containerPort: 3000 },
                    { containerPort: 3000, protocol: 'tcp' },
                ],
            })
            expect(result.success).toBe(false)
            if (!result.success) {
                expect(
                    result.error.issues.some((issue) =>
                        issue.message.includes('mapped twice')
                    )
                ).toBe(true)
            }
        })

        it('allows the same port number on a different protocol and rejects a duplicate name', () => {
            const differentProtocol = serviceSchema.safeParse({
                ...baseService,
                portMappings: [
                    { containerPort: 53, protocol: 'tcp' },
                    { containerPort: 53, protocol: 'udp' },
                ],
            })
            const duplicateName = serviceSchema.safeParse({
                ...baseService,
                portMappings: [
                    { name: 'dns', containerPort: 53 },
                    { name: 'dns', containerPort: 54 },
                ],
            })
            expect(differentProtocol.success).toBe(true)
            expect(duplicateName.success).toBe(false)
        })

        it('rejects a multi-process list whose process name is not a Procfile type', () => {
            const result = serviceSchema.safeParse({
                ...baseService,
                processes: [web, { ...worker, name: 'Worker One' }],
            })
            expect(result.success).toBe(false)
        })
    })
})
