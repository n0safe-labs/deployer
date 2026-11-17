import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import {
    buildReleaseManifest,
    resolveDeploymentRequest,
    type SavedServiceConfig,
} from './deployment-request-resolution'

const savedService = (): SavedServiceConfig => ({
    providerId: 'github',
    providerConfig: {
        sourceUrl: 'https://github.com/saved/repo',
        branch: 'release',
        rootPath: '/app',
        buildContext: './service',
        dockerfilePath: 'docker/Dockerfile',
        image: '',
        autoSyncEnabled: true,
        webhookEnabled: true,
        authSecretRef: 'default',
    },
    builderId: 'manual',
    builderConfig: {
        strategy: 'rolling',
        networkMode: 'overlay',
        gracefulShutdownSeconds: 30,
        startCommand: 'bun run start',
        args: ['--port', '8080'],
        ports: [8080],
        volumeMounts: ['/data:/app/data', '/cache:/app/cache'],
        secretRefs: ['env:API_TOKEN'],
    },
    port: 8080,
    healthCheckPath: '/ready',
    healthCheckInterval: 15,
    healthCheckTimeout: 5,
    healthCheckRetries: 4,
    environmentVariables: { API_TOKEN: 'super-secret' },
    resourceLimits: { cpu: '0.5', memory: '512m' },
    metadata: null,
})

describe('resolveDeploymentRequest (DEPLOY-002)', () => {
    it('takes source, builder, runner, port, health, command, resources and volumes from the saved service', () => {
        const settings = resolveDeploymentRequest({
            service: savedService(),
            // A hostile client cannot redirect the repository or change the plan.
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/attacker/repo',
                branch: 'main',
            },
        })

        expect(settings.source).toEqual({
            sourceType: 'github',
            repositoryUrl: 'https://github.com/saved/repo',
            branch: 'main',
        })
        expect(settings.builder).toBe('dockerfile')
        expect(settings.runner).toBe('dockerfile')
        expect(settings.effectiveConfig).toMatchObject({
            port: 8080,
            ports: [8080],
            startCommand: 'bun run start',
            args: ['--port', '8080'],
            volumes: ['/data:/app/data', '/cache:/app/cache'],
            secretRefs: ['env:API_TOKEN'],
            dockerfilePath: 'docker/Dockerfile',
            buildContext: './service',
            rootPath: '/app',
            healthCheck: {
                path: '/ready',
                intervalSeconds: 15,
                timeoutSeconds: 5,
                retries: 4,
            },
            resources: { cpu: '0.5', memory: '512m' },
        })
        expect(settings.runtimeRunnerOptions).toMatchObject({
            runner: 'dockerfile',
            startupCommand: 'bun run start',
            networkMode: 'overlay',
            cpuShares: 0.5,
            memoryLimitBytes: 512 * 1024 * 1024,
            healthCheckMaxRetries: 4,
        })
    })

    it('deploys with no client source at all (one-click)', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        expect(settings.source).toEqual({
            sourceType: 'github',
            repositoryUrl: 'https://github.com/saved/repo',
            branch: 'release',
        })
    })

    it('resolves a saved prebuilt image to the external builder', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                providerId: 'container-registry',
                providerConfig: {
                    ...savedService().providerConfig,
                    image: 'ghcr.io/acme/app:1.2.3',
                },
            },
        })

        expect(settings.source).toEqual({
            sourceType: 'custom',
            customData: { containerImage: 'ghcr.io/acme/app:1.2.3' },
        })
        expect(settings.builder).toBe('external')
        // The runner is left open so the registry can pick swarm on a swarm cluster
        // (DEPLOY-058); null is the "platform default" value, not a missing one.
        expect(settings.runner).toBeNull()
    })

    it('accepts only the upload id from the client for an upload bundle', () => {
        const settings = resolveDeploymentRequest({
            service: savedService(),
            source: {
                sourceType: 'upload',
                uploadId: 'bundle-1',
                uploadPath: '/etc',
            },
        })

        expect(settings.source).toEqual({
            sourceType: 'upload',
            uploadId: 'bundle-1',
            customData: { uploadId: 'bundle-1' },
        })
        // The client path is dropped; the upload provider resolves it from the durable
        // registry (DEPLOY-031), never from the trigger payload.
        expect(JSON.stringify(settings.source)).not.toContain('/etc')
    })

    it('fails with an actionable reason when the saved service has no source', () => {
        expect(() =>
            resolveDeploymentRequest({
                service: {
                    ...savedService(),
                    providerId: 'github',
                    providerConfig: null,
                },
            })
        ).toThrow(RuntimeInvalid)
    })
})

describe('buildReleaseManifest (DEPLOY-003)', () => {
    it('persists the plan and env REFS, never a secret value', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })
        const manifest = buildReleaseManifest({
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
            environment: 'production',
            environmentId: 'env-1',
            actorUserId: 'user-1',
            settings,
            environmentVariables: { API_TOKEN: 'super-secret', PORT: '8080' },
            now: new Date('2026-11-17T00:00:00.000Z'),
        })

        expect(manifest).toMatchObject({
            schema: 1,
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
            parentDeploymentId: null,
            actor: { userId: 'user-1' },
            plan: { builder: 'dockerfile', runner: 'dockerfile' },
        })
        expect(manifest.planHash).toMatch(/^[a-f0-9]{64}$/)
        expect(manifest.environmentVariables.API_TOKEN?.ref).toBe(
            'env:API_TOKEN'
        )
        expect(manifest.environmentVariables.API_TOKEN?.hash).toMatch(
            /^[a-f0-9]{64}$/
        )
        expect(JSON.stringify(manifest)).not.toContain('super-secret')
    })

    it('hashes identically for the same plan and differently when it changes', () => {
        const build = (repositoryUrl: string) =>
            buildReleaseManifest({
                deploymentId: 'deployment-1',
                serviceId: 'service-1',
                environment: 'production',
                environmentId: null,
                actorUserId: null,
                settings: resolveDeploymentRequest({
                    service: {
                        ...savedService(),
                        providerConfig: {
                            ...savedService().providerConfig,
                            sourceUrl: repositoryUrl,
                        },
                    },
                }),
                environmentVariables: {},
            }).planHash

        expect(build('https://github.com/saved/repo')).toBe(
            build('https://github.com/saved/repo')
        )
        expect(build('https://github.com/saved/repo')).not.toBe(
            build('https://github.com/saved/other')
        )
    })
})
