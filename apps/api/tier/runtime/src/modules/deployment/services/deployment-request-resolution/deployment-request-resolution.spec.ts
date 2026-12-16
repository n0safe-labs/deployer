import { describe, expect, it } from 'vitest'

import { RuntimeInvalid } from '../../../../core/runtime.errors'

import {
    applyResolvedExecutionRules,
    buildReleaseManifest,
    diffDeployableConfig,
    hashDeployableConfig,
    hashEnvironmentVariables,
    resolveBuildInputs,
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

    it('resolves saved build resources and carries them in the effective config', () => {
        const base = savedService()
        const settings = resolveDeploymentRequest({
            service: {
                ...base,
                builderConfig: {
                    ...base.builderConfig,
                    buildResources: {
                        timeoutSeconds: 240,
                        cpuCores: 4,
                        memoryMiB: 2048,
                    },
                },
            },
        })

        expect(settings.buildResources).toEqual({
            timeoutSeconds: 240,
            cpuCores: 4,
            memoryMiB: 2048,
        })
        expect(settings.effectiveConfig.buildResources).toEqual({
            timeoutSeconds: 240,
            cpuCores: 4,
            memoryMiB: 2048,
        })
    })

    it('ignores out-of-range build resources instead of clamping them', () => {
        const base = savedService()
        const settings = resolveDeploymentRequest({
            service: {
                ...base,
                builderConfig: {
                    ...base.builderConfig,
                    buildResources: {
                        timeoutSeconds: 30,
                        cpuCores: 0,
                        memoryMiB: 64,
                    },
                },
            },
        })

        expect(settings.buildResources).toBeNull()
        expect(settings.effectiveConfig).not.toHaveProperty('buildResources')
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

    it('carries the richer probe into the effective config (PROJ-047)', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                healthCheckMethod: 'HEAD',
                healthCheckScheme: 'https',
                healthCheckHost: 'localhost',
                healthCheckPort: 8443,
                healthCheckStartPeriod: 20,
                healthCheckExpectedStatus: 204,
                healthCheckExpectedText: 'ready',
                healthCheckCommand: 'true',
            },
        })

        expect(settings.effectiveConfig.healthCheck).toEqual({
            path: '/ready',
            intervalSeconds: 15,
            timeoutSeconds: 5,
            retries: 4,
            method: 'HEAD',
            scheme: 'https',
            host: 'localhost',
            port: 8443,
            startPeriodSeconds: 20,
            expectedStatus: 204,
            expectedText: 'ready',
            command: 'true',
        })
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

    it('resolves the release phase (DEPLOY-054) from the saved builder config', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...(savedService().builderConfig ?? {}),
                    preDeployCommand: 'bun run migrate',
                    postDeployCommand: 'bun run seed',
                    lifecycleCommandTimeoutSeconds: 900,
                },
            },
        })

        expect(settings.lifecycleCommands).toEqual({
            preDeployCommand: 'bun run migrate',
            postDeployCommand: 'bun run seed',
            timeoutSeconds: 900,
            preDeploySnapshot: false,
            requirePreDeployMigration: false,
        })
        // The sealed plan carries the commands, so the executor runs what was resolved at trigger time.
        expect(settings.effectiveConfig.lifecycleCommands).toEqual(
            settings.lifecycleCommands
        )
    })

    it('has no release phase when the service configures none', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        expect(settings.lifecycleCommands).toBeNull()
        expect(settings.effectiveConfig.lifecycleCommands).toBeNull()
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

    it('maps processes and extra port mappings into the runner spec (PROJ-048)', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                processes: [
                    { name: 'web', role: 'web', replicas: 2 },
                    {
                        name: 'worker',
                        role: 'worker',
                        command: 'bun run consumer',
                        replicas: 1,
                    },
                ],
                portMappings: [
                    { name: 'http', containerPort: 8080, protocol: 'tcp' },
                    {
                        name: 'metrics',
                        containerPort: 9090,
                        hostPort: 19090,
                        protocol: 'tcp',
                    },
                ],
            },
        })

        // The sealed plan records what deploy consumed...
        expect(settings.effectiveConfig).toMatchObject({
            processes: [
                { name: 'web', role: 'web', replicas: 2 },
                { name: 'worker', role: 'worker', replicas: 1 },
            ],
            portMappings: [
                { name: 'http', containerPort: 8080, protocol: 'tcp' },
                {
                    name: 'metrics',
                    containerPort: 9090,
                    hostPort: 19090,
                    protocol: 'tcp',
                },
            ],
        })
        // ...and the runner receives the same topology in its own narrow spec.
        expect(settings.runtimeRunnerOptions).toMatchObject({
            runner: 'dockerfile',
            processes: [
                { name: 'web', role: 'web', replicas: 2 },
                { name: 'worker', role: 'worker', replicas: 1 },
            ],
            portMappings: [
                { name: 'http', containerPort: 8080, protocol: 'tcp' },
                {
                    name: 'metrics',
                    containerPort: 9090,
                    hostPort: 19090,
                    protocol: 'tcp',
                },
            ],
        })
    })

    it('leaves processes and port mappings off a single-process runner spec', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        expect(settings.effectiveConfig.processes).toEqual([])
        expect(settings.effectiveConfig.portMappings).toEqual([])
        expect(settings.runtimeRunnerOptions).not.toHaveProperty('processes')
        expect(settings.runtimeRunnerOptions).not.toHaveProperty('portMappings')
    })

    it('carries sidecars and config files into the plan, hashing file content', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderId: 'compose',
                sidecars: [
                    {
                        name: 'redis-exporter',
                        image: 'oliver006/redis_exporter:v1.62.0',
                        env: { REDIS_ADDR: 'redis://127.0.0.1:6379' },
                        envSecretKeys: ['REDIS_PASSWORD'],
                        memory: '128m',
                        ports: [9121],
                        readOnlyRoot: true,
                    },
                ],
                configFiles: [
                    {
                        name: 'redis.conf',
                        target: '/etc/redis/redis.conf',
                        content: 'maxmemory 256mb\n',
                    },
                ],
            },
        })

        // The runner receives the rendered material...
        expect(settings.runtimeRunnerOptions).toMatchObject({
            runner: 'docker_compose',
            sidecars: [
                {
                    name: 'redis-exporter',
                    image: 'oliver006/redis_exporter:v1.62.0',
                },
            ],
            configFiles: [
                {
                    name: 'redis.conf',
                    target: '/etc/redis/redis.conf',
                    content: 'maxmemory 256mb\n',
                },
            ],
        })
        // ...while the sealed plan records a digest, never the content.
        const summary = settings.effectiveConfig.configFiles as Record<
            string,
            unknown
        >[]
        expect(summary).toEqual([
            expect.objectContaining({
                name: 'redis.conf',
                target: '/etc/redis/redis.conf',
                readOnly: true,
                sizeBytes: 16,
            }),
        ])
        expect(summary[0]).not.toHaveProperty('content')
        expect(summary[0]?.sha256).toMatch(/^[0-9a-f]{64}$/)
    })

    it('refuses duplicate mount targets and oversized config files without echoing content', () => {
        const file = {
            name: 'redis.conf',
            target: '/etc/redis/redis.conf',
            content: 'maxmemory 256mb\n',
        }

        expect(() =>
            resolveDeploymentRequest({
                service: {
                    ...savedService(),
                    builderId: 'compose',
                    configFiles: [file, { ...file, name: 'redis-copy.conf' }],
                },
            })
        ).toThrowError(/mount target '\/etc\/redis\/redis\.conf' is used twice/)

        try {
            resolveDeploymentRequest({
                service: {
                    ...savedService(),
                    builderId: 'compose',
                    configFiles: [
                        {
                            ...file,
                            content: 'SECRET=' + 'x'.repeat(1024 * 1024),
                        },
                    ],
                },
            })
            throw new Error('expected a refusal')
        } catch (error) {
            expect(error).toBeInstanceOf(RuntimeInvalid)
            const reason = (error as RuntimeInvalid).reason
            expect(reason).toContain('exceeds 1048576 bytes')
            expect(reason).not.toContain('SECRET=')
            expect(reason).not.toContain('xxxx')
        }
    })

    it('keeps the explicit kubernetes runner and seals its cluster options', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderId: 'kubernetes',
                builderConfig: {
                    ...savedService().builderConfig,
                    namespace: 'workloads',
                    deploymentName: 'web',
                    serviceAccountName: 'deployer-workloads',
                },
            },
        })

        expect(settings.builder).toBe('dockerfile')
        expect(settings.runner).toBe('kubernetes')
        expect(settings.runtimeRunnerOptions).toMatchObject({
            runner: 'kubernetes',
            kubernetes: {
                namespace: 'workloads',
                deploymentName: 'web',
                serviceAccountName: 'deployer-workloads',
            },
        })
    })

    it('keeps the explicit nomad runner and seals its job options', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderId: 'nomad',
                providerConfig: {
                    ...savedService().providerConfig,
                    dockerfilePath: '',
                },
                builderConfig: {
                    ...savedService().builderConfig,
                    jobName: 'web',
                    datacenter: 'eu',
                    nomadNamespace: 'prod',
                },
            },
        })

        // No Dockerfile pinned: the artifact builder auto-detects one; the
        // runner choice is still the explicit nomad kind.
        expect(settings.builder).toBeNull()
        expect(settings.runner).toBe('nomad')
        expect(settings.runtimeRunnerOptions).toMatchObject({
            runner: 'nomad',
            nomad: {
                jobName: 'web',
                datacenter: 'eu',
                nomadNamespace: 'prod',
            },
        })
    })

    it('never defaults an unset runner to kubernetes or nomad', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                providerConfig: {
                    ...savedService().providerConfig,
                    dockerfilePath: '',
                },
            },
        })
        expect(settings.runner).toBeNull()
        expect(settings.runtimeRunnerOptions?.runner).toBe('docker')
    })

    it('keeps the compose runner for a registry image when the service saved it', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                providerId: 'container-registry',
                providerConfig: {
                    ...savedService().providerConfig,
                    image: 'redis:7-alpine',
                },
                builderId: 'compose',
                sidecars: [
                    {
                        name: 'redis-exporter',
                        image: 'oliver006/redis_exporter:v1.62.0',
                    },
                ],
            },
        })

        expect(settings.source).toEqual({
            sourceType: 'custom',
            customData: { containerImage: 'redis:7-alpine' },
        })
        expect(settings.builder).toBe('docker_compose')
        expect(settings.runner).toBe('docker_compose')
    })
})

describe('service file patches (FEAT-046)', () => {
    it('resolves the saved overlays and seals only their hashes into the plan', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                patches: [
                    { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
                    { path: 'deploy/nginx.conf', content: 'server {}\n' },
                ],
            },
        })

        expect(settings.patches).toEqual([
            { path: 'Dockerfile', content: 'FROM alpine:3.20\n' },
            { path: 'deploy/nginx.conf', content: 'server {}\n' },
        ])
        const planned = settings.effectiveConfig.patches as {
            path: string
            sha256: string
        }[]
        expect(planned.map((entry) => entry.path)).toEqual([
            'Dockerfile',
            'deploy/nginx.conf',
        ])
        expect(planned[0]?.sha256).toMatch(/^[0-9a-f]{64}$/)
        expect(JSON.stringify(settings.effectiveConfig)).not.toContain(
            'FROM alpine'
        )
    })

    it('keeps the plan shape unchanged when the service has no patches', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        expect(settings.patches).toEqual([])
        expect(settings.effectiveConfig).not.toHaveProperty('patches')
    })

    it('refuses an unsafe stored path before a plan is sealed', () => {
        expect(() =>
            resolveDeploymentRequest({
                service: {
                    ...savedService(),
                    patches: [{ path: '../escape.txt', content: 'x' }],
                },
            })
        ).toThrow(RuntimeInvalid)
    })

    it('never writes patch content into the release manifest', () => {
        const content = 'secret-build-instruction'
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                patches: [{ path: 'Dockerfile', content }],
            },
        })

        const manifest = buildReleaseManifest({
            deploymentId: 'dep-patcher',
            serviceId: 'svc-patcher',
            environment: 'production',
            environmentId: null,
            actorUserId: null,
            settings,
            environmentVariables: {},
        })

        expect(JSON.stringify(manifest)).not.toContain(content)
        expect(manifest.effectiveConfig).toMatchObject({
            patches: [
                expect.objectContaining({
                    path: 'Dockerfile',
                    sha256: expect.stringMatching(/^[0-9a-f]{64}$/),
                }),
            ],
        })
    })
})

describe('resolveBuildInputs (DEPLOY-048)', () => {
    it('takes literal build args and resolves declared build secrets from the environment', () => {
        expect(
            resolveBuildInputs({
                builderConfig: {
                    buildArgs: { PUBLIC_FLAG: '1', PORT: 8080 },
                    buildSecrets: ['NPM_TOKEN'],
                },
                environment: { NPM_TOKEN: 's3cret-value' },
            })
        ).toEqual({
            // A non-string arg value is dropped, not stringified into the image.
            buildArgs: { PUBLIC_FLAG: '1' },
            buildSecrets: { NPM_TOKEN: 's3cret-value' },
            runtimeEnvironment: { NPM_TOKEN: 's3cret-value' },
        })
    })

    it('refuses a declared build secret that the environment does not provide', () => {
        expect(() =>
            resolveBuildInputs({
                builderConfig: { buildSecrets: ['NPM_TOKEN'] },
                environment: {},
            })
        ).toThrow(RuntimeInvalid)
    })
})

describe('resolveBuildInputs build/runtime scope (PROJ-025)', () => {
    const environment = {
        VITE_API_URL: 'https://api.example.test',
        NPM_TOKEN: 'npm_live_token',
        DATABASE_URL: 'postgres://db',
        PORT: '3000',
    }

    it('sends a build-only key to the builder and removes it from the runtime env', () => {
        const resolved = resolveBuildInputs({
            builderConfig: null,
            environment,
            scopes: { VITE_API_URL: 'build' },
            secretKeys: [],
        })

        expect(resolved.buildArgs).toEqual({
            VITE_API_URL: 'https://api.example.test',
        })
        expect(resolved.buildSecrets).toEqual({})
        expect(resolved.runtimeEnvironment).toEqual({
            NPM_TOKEN: 'npm_live_token',
            DATABASE_URL: 'postgres://db',
            PORT: '3000',
        })
    })

    it('mounts a build-only secret as a build secret, never as an arg or a runtime value', () => {
        const resolved = resolveBuildInputs({
            builderConfig: null,
            environment,
            scopes: { NPM_TOKEN: 'build' },
            secretKeys: ['NPM_TOKEN'],
        })

        expect(resolved.buildSecrets).toEqual({ NPM_TOKEN: 'npm_live_token' })
        expect(resolved.buildArgs).toEqual({})
        expect(resolved.runtimeEnvironment).not.toHaveProperty('NPM_TOKEN')
        // The value survives JSON serialization of the runtime half only when it
        // was never there: the payload the workload receives has no token.
        expect(JSON.stringify(resolved.runtimeEnvironment)).not.toContain(
            'npm_live_token'
        )
    })

    it('passes a `both` key to each side', () => {
        const resolved = resolveBuildInputs({
            builderConfig: null,
            environment,
            scopes: { VITE_API_URL: 'both' },
            secretKeys: [],
        })

        expect(resolved.buildArgs.VITE_API_URL).toBe('https://api.example.test')
        expect(resolved.runtimeEnvironment.VITE_API_URL).toBe(
            'https://api.example.test'
        )
    })

    it('treats an absent scope as runtime and a literal builder arg as the winner', () => {
        const resolved = resolveBuildInputs({
            builderConfig: { buildArgs: { VITE_API_URL: 'declared' } },
            environment,
            scopes: { VITE_API_URL: 'build' },
            secretKeys: [],
        })

        expect(resolved.buildArgs).toEqual({ VITE_API_URL: 'declared' })
        expect(resolved.runtimeEnvironment.PORT).toBe('3000')
    })

    it('leaves the environment untouched when no key is scoped', () => {
        const resolved = resolveBuildInputs({
            builderConfig: null,
            environment,
        })

        expect(resolved.runtimeEnvironment).toEqual(environment)
        expect(resolved.buildArgs).toEqual({})
        expect(resolved.buildSecrets).toEqual({})
    })

    it('refuses a scoped reference instead of baking `${{…}}` into a build arg', () => {
        expect(() =>
            resolveBuildInputs({
                builderConfig: null,
                environment: { DATABASE_URL: '${{dep.db.internalUrl}}' },
                scopes: { DATABASE_URL: 'build' },
                secretKeys: [],
            })
        ).toThrow(/build input must be a literal/)
    })
})

describe('service replicas, reservations and restart policy (PROJ-042/043)', () => {
    it('carries the saved replica count, reservation and restart policy into the plan', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                replicas: 3,
                restartPolicy: {
                    condition: 'on-failure',
                    maxAttempts: 5,
                    delaySeconds: 10,
                },
                resourceLimits: {
                    cpu: '1',
                    memory: '1g',
                    reservations: { cpu: '0.5', memory: '512m' },
                },
                builderConfig: {
                    ...savedService().builderConfig,
                    gracefulShutdownSeconds: 45,
                },
            },
        })

        expect(settings.runtimeRunnerOptions).toMatchObject({
            replicas: 3,
            restartPolicy: 'on-failure',
            restartMaxAttempts: 5,
            restartDelaySeconds: 10,
            // The saved `gracefulShutdownSeconds` reaches the runner as the stop grace.
            stopGraceSeconds: 45,
            cpuShares: 1,
            memoryLimitBytes: 1024 * 1024 * 1024,
            cpuReservationShares: 0.5,
            memoryReservationBytes: 512 * 1024 * 1024,
        })
        expect(settings.effectiveConfig).toMatchObject({
            replicas: 3,
            restartPolicy: {
                condition: 'on-failure',
                maxAttempts: 5,
                delaySeconds: 10,
            },
            resources: {
                cpu: '1',
                memory: '1g',
                reservations: { cpu: '0.5', memory: '512m' },
            },
        })
    })

    it('invents no replica count, reservation or restart policy when none is saved', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })
        const options = settings.runtimeRunnerOptions

        expect(options).not.toHaveProperty('replicas')
        expect(options).not.toHaveProperty('restartPolicy')
        expect(options).not.toHaveProperty('cpuReservationShares')
        expect(options).not.toHaveProperty('memoryReservationBytes')
        expect(settings.effectiveConfig.replicas).toBeNull()
    })
})

describe('advanced scheduling from the saved service (FEAT-045)', () => {
    it('carries placement, update config and stop grace into the runner options', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    gracefulShutdownSeconds: 45,
                    placement: {
                        constraints: [
                            'node.labels.zone == eu-west',
                            'node.role != manager',
                        ],
                        strategy: 'spread',
                    },
                    updateConfig: {
                        parallelism: 2,
                        delayMs: 1000,
                        monitorMs: 500,
                        order: 'stop-first',
                        failureAction: 'pause',
                        maxFailureRatio: 0.25,
                    },
                },
            },
        })

        expect(settings.runtimeRunnerOptions).toMatchObject({
            stopGraceSeconds: 45,
            updateParallelism: 2,
            updateDelayMs: 1000,
            updateMonitorMs: 500,
            updateOrder: 'stop-first',
            updateFailureAction: 'pause',
            updateMaxFailureRatio: 0.25,
            placement: {
                constraints: [
                    'node.labels.zone == eu-west',
                    'node.role != manager',
                ],
                strategy: 'spread',
            },
        })
    })

    it('carries the B05 region placement into the runner options', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    placement: {
                        constraints: [],
                        regions: ['eu-west', 'us-east'],
                        allowCrossRegionFailover: true,
                    },
                },
            },
        })

        expect(settings.runtimeRunnerOptions?.placement).toEqual({
            constraints: [],
            regions: ['eu-west', 'us-east'],
            allowCrossRegionFailover: true,
        })
    })

    it('omits the scheduler options when the service configures none', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })
        const options = settings.runtimeRunnerOptions

        expect(options).not.toHaveProperty('placement')
        expect(options).not.toHaveProperty('updateParallelism')
        expect(options).not.toHaveProperty('updateDelayMs')
        expect(options).not.toHaveProperty('updateMonitorMs')
        expect(options).not.toHaveProperty('updateOrder')
        expect(options).not.toHaveProperty('updateFailureAction')
        expect(options).not.toHaveProperty('updateMaxFailureRatio')
    })
})

describe('resolveDeploymentRequest auto-sleep policy', () => {
    it('carries the service default into the sealed plan', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: { enabled: true, idleSeconds: 1800 },
                },
            },
            environment: 'preview',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 1800,
            applyTo: 'previews',
        })
    })

    it('lets the target environment override only the idle window', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: { enabled: true, idleSeconds: 1800 },
                    environmentAutoSleep: {
                        preview: { enabled: true, idleSeconds: 300 },
                    },
                },
            },
            environment: 'preview',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 300,
            applyTo: 'previews',
        })
    })

    it('keeps a workload warm when the environment disables sleeping', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: { enabled: true, idleSeconds: 900 },
                    environmentAutoSleep: {
                        production: { enabled: false },
                    },
                },
            },
            environment: 'production',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: false,
            idleSeconds: 900,
            applyTo: 'previews',
        })
    })

    it('seals the service schedule into the plan', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: {
                        enabled: true,
                        idleSeconds: 1800,
                        schedule: {
                            timezone: 'Europe/Paris',
                            start: '22:00',
                            end: '06:00',
                            days: [1, 2, 3, 4, 5],
                        },
                    },
                },
            },
            environment: 'preview',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 1800,
            schedule: {
                timezone: 'Europe/Paris',
                start: '22:00',
                end: '06:00',
                days: [1, 2, 3, 4, 5],
            },
            applyTo: 'previews',
        })
    })

    it('merges an environment schedule field by field over the service schedule', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: {
                        enabled: true,
                        idleSeconds: 1800,
                        schedule: {
                            timezone: 'Europe/Paris',
                            start: '22:00',
                            end: '06:00',
                            days: [1, 2, 3, 4, 5],
                        },
                    },
                    environmentAutoSleep: {
                        preview: {
                            enabled: true,
                            schedule: {
                                timezone: 'America/New_York',
                                start: '20:00',
                                end: '08:00',
                            },
                        },
                    },
                },
            },
            environment: 'preview',
        })

        // The environment names the zone and hours; the service day list survives.
        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 1800,
            schedule: {
                timezone: 'America/New_York',
                start: '20:00',
                end: '08:00',
                days: [1, 2, 3, 4, 5],
            },
            applyTo: 'previews',
        })
    })

    it('keeps the service schedule when only the environment idle window changes', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: {
                        enabled: true,
                        schedule: {
                            timezone: 'UTC',
                            start: '00:00',
                            end: '06:00',
                        },
                    },
                    environmentAutoSleep: {
                        preview: { enabled: true, idleSeconds: 300 },
                    },
                },
            },
            environment: 'preview',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 300,
            schedule: {
                timezone: 'UTC',
                start: '00:00',
                end: '06:00',
            },
            applyTo: 'previews',
        })
    })

    it('seals the environment applyTo scope into the plan', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: { enabled: true, applyTo: 'all' },
                    environmentAutoSleep: {
                        staging: { enabled: true, applyTo: 'previews' },
                    },
                },
            },
            environment: 'production',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            applyTo: 'all',
        })

        const staging = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: { enabled: true, applyTo: 'all' },
                    environmentAutoSleep: {
                        staging: { enabled: true, applyTo: 'previews' },
                    },
                },
            },
            environment: 'staging',
        })
        expect(staging.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            applyTo: 'previews',
        })
    })

    it('inherits the service scope when an environment omits applyTo', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: { enabled: true, applyTo: 'all' },
                    environmentAutoSleep: {
                        staging: { enabled: true, idleSeconds: 300 },
                    },
                },
            },
            environment: 'staging',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 300,
            applyTo: 'all',
        })
    })

    it('drops an unreadable schedule and keeps the idle policy', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoSleep: {
                        enabled: true,
                        idleSeconds: 600,
                        schedule: {
                            timezone: 'Mars/Olympus_Mons',
                            start: '25:00',
                            end: '06:00',
                        },
                    },
                },
            },
            environment: 'preview',
        })

        expect(settings.runtimeRunnerOptions?.autoSleep).toEqual({
            enabled: true,
            idleSeconds: 600,
            applyTo: 'previews',
        })
    })
})

describe('resolveDeploymentRequest autoscaling policy', () => {
    it('seals the resolved policy with schema defaults', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoscaling: {
                        enabled: true,
                        minReplicas: 2,
                        maxReplicas: 8,
                        targetCpuPercent: 70,
                    },
                },
            },
            environment: 'production',
        })

        expect(settings.runtimeRunnerOptions?.autoscaling).toEqual({
            enabled: true,
            minReplicas: 2,
            maxReplicas: 8,
            targetCpuPercent: 70,
            cooldownSeconds: 300,
        })
    })

    it('drops an impossible stored policy instead of sealing it', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    autoscaling: {
                        enabled: true,
                        minReplicas: 9,
                        maxReplicas: 2,
                    },
                },
            },
            environment: 'production',
        })

        expect(settings.runtimeRunnerOptions).not.toHaveProperty('autoscaling')
    })
})

describe('applyResolvedExecutionRules (DEPLOY-060/061)', () => {
    it('replaces the plan replicas and resource limits with the resolved values', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        const applied = applyResolvedExecutionRules(settings, {
            replicas: { min: 1, desired: 3, max: 5 },
            resources: { cpuMillicores: 1500, memoryMb: 1024 },
        })

        expect(applied.runtimeRunnerOptions).toMatchObject({
            replicas: 3,
            cpuShares: 1.5,
            memoryLimitBytes: 1024 * 1024 * 1024,
        })
    })

    it('keeps the service limits when no project default applies', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        const applied = applyResolvedExecutionRules(settings, {
            replicas: { min: 1, desired: 2, max: 5 },
            resources: null,
        })

        expect(applied.runtimeRunnerOptions).toMatchObject({
            replicas: 2,
            cpuShares: 0.5,
            memoryLimitBytes: 512 * 1024 * 1024,
        })
    })

    it('keeps a saved reservation when the resolved limits replace the cap', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                resourceLimits: {
                    cpu: '1',
                    memory: '1g',
                    reservations: { cpu: '0.25', memory: '256m' },
                },
            },
        })

        const applied = applyResolvedExecutionRules(settings, {
            replicas: { min: 1, desired: 2, max: 5 },
            resources: { cpuMillicores: 2000, memoryMb: 2048 },
        })

        expect(applied.runtimeRunnerOptions).toMatchObject({
            cpuShares: 2,
            memoryLimitBytes: 2048 * 1024 * 1024,
            cpuReservationShares: 0.25,
            memoryReservationBytes: 256 * 1024 * 1024,
        })
    })

    it('carries a canary weight and explicit steps into the sealed strategy', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    strategy: 'canary',
                    strategyOptions: {
                        canaryPauseSeconds: 30,
                        canaryWeight: 25,
                        canarySteps: [
                            { weight: 10, pauseSeconds: 5 },
                            { weight: 50 },
                        ],
                    },
                },
            },
            environment: 'production',
        })

        expect(settings.runtimeRunnerOptions?.deploymentStrategy).toEqual({
            mode: 'canary',
            canaryPauseSeconds: 30,
            canaryWeight: 25,
            canarySteps: [{ weight: 10, pauseSeconds: 5 }, { weight: 50 }],
        })
    })

    it('leaves a plan with no runtime options untouched', () => {
        const settings = {
            ...resolveDeploymentRequest({ service: savedService() }),
        }
        const withoutOptions = { ...settings, runtimeRunnerOptions: null }

        expect(
            applyResolvedExecutionRules(withoutOptions, {
                replicas: { min: 1, desired: 2, max: 5 },
                resources: null,
            })
        ).toBe(withoutOptions)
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

describe('redeploy-needed config hash (PROJ-030)', () => {
    const snapshot = (
        effectiveConfig: Record<string, unknown> = { port: 8080 },
        environment: Record<string, string> = { API_TOKEN: 'secret-1' }
    ) => ({
        effectiveConfig,
        environmentVariables: hashEnvironmentVariables(environment),
    })

    it('is stable for the same config and env regardless of key order', () => {
        expect(
            hashDeployableConfig(
                snapshot(
                    { port: 8080, cpu: '0.5', nested: { a: 1, b: 2 } },
                    {
                        B: 'two',
                        A: 'one',
                    }
                )
            )
        ).toBe(
            hashDeployableConfig({
                effectiveConfig: {
                    nested: { b: 2, a: 1 },
                    cpu: '0.5',
                    port: 8080,
                },
                environmentVariables: hashEnvironmentVariables({
                    A: 'one',
                    B: 'two',
                }),
            })
        )
    })

    it('changes when a port, health check or env value changes', () => {
        const base = snapshot()

        expect(
            hashDeployableConfig(
                snapshot({ port: 9090 }, { API_TOKEN: 'secret-1' })
            )
        ).not.toBe(hashDeployableConfig(base))
        expect(
            hashDeployableConfig(
                snapshot(
                    { port: 8080, healthCheck: { path: '/ready' } },
                    { API_TOKEN: 'secret-1' }
                )
            )
        ).not.toBe(hashDeployableConfig(base))
        expect(
            hashDeployableConfig(
                snapshot({ port: 8080 }, { API_TOKEN: 'secret-2' })
            )
        ).not.toBe(hashDeployableConfig(base))
    })

    it('ignores the per-run source ref: a new commit is not a config change', () => {
        const saved = {
            port: 8080,
            source: {
                sourceType: 'github',
                repositoryUrl: 'https://github.com/saved/repo',
                branch: 'main',
            },
        }
        const ran = {
            ...saved,
            source: { ...saved.source, commitSha: 'a'.repeat(40) },
        }

        expect(hashDeployableConfig(snapshot(ran))).toBe(
            hashDeployableConfig(snapshot(saved))
        )
        expect(
            diffDeployableConfig({
                deployed: snapshot(ran),
                current: snapshot(saved),
            })
        ).toEqual({ changes: [], truncated: false })
    })

    it('names the changed config path and env key without a value', () => {
        const diff = diffDeployableConfig({
            deployed: snapshot({ port: 8080 }, { API_TOKEN: 'old' }),
            current: snapshot({ port: 9090 }, { API_TOKEN: 'new' }),
        })

        expect(diff).toEqual({
            changes: [
                { kind: 'config', key: 'port' },
                { kind: 'environment', key: 'API_TOKEN' },
            ],
            truncated: false,
        })
        expect(JSON.stringify(diff)).not.toContain('old')
        expect(JSON.stringify(diff)).not.toContain('new')
    })

    it('folds a secret into a hash instead of carrying it', () => {
        expect(
            hashEnvironmentVariables({ API_TOKEN: 'secret' }).API_TOKEN?.hash
        ).not.toBe('secret')
    })

    it('caps the change list and says it did', () => {
        const deployed: Record<string, string> = {}
        const current: Record<string, string> = {}
        for (let index = 0; index < 5; index += 1) {
            deployed[`K${String(index)}`] = 'a'
            current[`K${String(index)}`] = 'b'
        }

        const diff = diffDeployableConfig({
            deployed: snapshot({}, deployed),
            current: snapshot({}, current),
            limit: 2,
        })

        expect(diff.changes).toHaveLength(2)
        expect(diff.truncated).toBe(true)
    })
})

describe('saved runner/provider vocabulary (PROJ-041)', () => {
    it('deploys a compose stack through the docker_compose builder and runner', () => {
        for (const builderId of ['compose', 'orchestrator'] as const) {
            const settings = resolveDeploymentRequest({
                service: {
                    ...savedService(),
                    // No Dockerfile to find: the registry mapping, not the file
                    // detection, is what selects the compose build.
                    providerConfig: {
                        ...savedService().providerConfig,
                        dockerfilePath: '',
                    },
                    builderId,
                    builderConfig: {
                        strategy: 'rolling',
                        networkMode: 'bridge',
                        gracefulShutdownSeconds: 30,
                        appName: 'acme',
                        composeFile: 'compose.yaml',
                        profiles: [],
                        environment: {},
                        declaredServices: [],
                    },
                },
            })

            expect(settings.builder, builderId).toBe('docker_compose')
            expect(settings.runner, builderId).toBe('docker_compose')
        }
    })

    it('refuses a runner id nothing executes instead of deploying it as docker', () => {
        for (const builderId of ['worker-runtime', 'mock'] as const) {
            expect(
                () =>
                    resolveDeploymentRequest({
                        service: { ...savedService(), builderId },
                    }),
                `runner '${builderId}'`
            ).toThrow(new RegExp(`'${builderId}' cannot be deployed`))
        }
    })

    it('resolves the static builder to the static runner', () => {
        const resolved = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderId: 'static',
                builderConfig: {
                    strategy: 'rolling',
                    buildCommand:
                        'mkdir -p dist && cp index.html dist/index.html',
                    outputDir: 'dist',
                },
            },
        })
        expect(resolved.builder).toBe('static')
        expect(resolved.runner).toBe('static')
        expect(resolved.runtimeRunnerOptions).toMatchObject({
            runner: 'static',
            staticSite: {
                buildCommand: 'mkdir -p dist && cp index.html dist/index.html',
                outputDir: 'dist',
            },
        })
    })

    it('resolves the static hosting options, keeping explicit false values', () => {
        const resolved = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderId: 'static',
                builderConfig: {
                    strategy: 'recreate',
                    networkMode: 'bridge',
                    gracefulShutdownSeconds: 30,
                    buildCommand: 'true',
                    spaFallback: false,
                    cleanUrls: true,
                    trailingSlash: 'always',
                    cacheControl: {
                        default: 'public, max-age=0, must-revalidate',
                        assets: 'public, max-age=3600',
                    },
                    headers: { 'X-Frame-Options': 'DENY' },
                    redirects: [{ from: '/old', to: '/new', status: 308 }],
                },
            },
        })
        expect(resolved.runtimeRunnerOptions).toMatchObject({
            runner: 'static',
            staticSite: {
                buildCommand: 'true',
                spaFallback: false,
                cleanUrls: true,
                trailingSlash: 'always',
                cacheControl: {
                    default: 'public, max-age=0, must-revalidate',
                    assets: 'public, max-age=3600',
                },
                headers: { 'X-Frame-Options': 'DENY' },
                redirects: [{ from: '/old', to: '/new', status: 308 }],
            },
        })
    })

    it('ignores an unknown trailing-slash value instead of forwarding it', () => {
        const resolved = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderId: 'static',
                builderConfig: {
                    strategy: 'recreate',
                    networkMode: 'bridge',
                    gracefulShutdownSeconds: 30,
                    buildCommand: 'true',
                    trailingSlash: 'sometimes',
                },
            },
        })
        expect(
            resolved.runtimeRunnerOptions?.runner === 'static'
                ? resolved.runtimeRunnerOptions.staticSite
                : null
        ).not.toHaveProperty('trailingSlash')
    })

    it('resolves the Bitbucket provider to its own source arm', () => {
        const resolved = resolveDeploymentRequest({
            service: {
                ...savedService(),
                providerId: 'bitbucket',
                providerConfig: {
                    ...savedService().providerConfig,
                    sourceUrl: 'https://bitbucket.org/acme/repo.git',
                },
            },
        })
        expect(resolved.source).toMatchObject({
            sourceType: 'bitbucket',
            repositoryUrl: 'https://bitbucket.org/acme/repo.git',
        })
    })
})

describe('security scan policy (FEAT-067)', () => {
    it('defaults to disabled, high and fail-on-scanner-error', () => {
        const settings = resolveDeploymentRequest({ service: savedService() })

        expect(settings.securityScan).toEqual({
            enabled: false,
            severityThreshold: 'high',
            failOnScannerError: true,
        })
    })

    it('resolves the saved policy and seals it into the release manifest plan', () => {
        const settings = resolveDeploymentRequest({
            service: {
                ...savedService(),
                builderConfig: {
                    ...savedService().builderConfig,
                    securityScan: {
                        enabled: true,
                        severityThreshold: 'medium',
                        failOnScannerError: false,
                    },
                },
            },
        })

        expect(settings.securityScan).toEqual({
            enabled: true,
            severityThreshold: 'medium',
            failOnScannerError: false,
        })

        const manifest = buildReleaseManifest({
            deploymentId: 'deployment-1',
            serviceId: 'service-1',
            environment: 'production',
            environmentId: null,
            actorUserId: 'user-1',
            settings,
            environmentVariables: {},
        })
        expect(manifest.plan.securityScan).toEqual(settings.securityScan)
    })
})
