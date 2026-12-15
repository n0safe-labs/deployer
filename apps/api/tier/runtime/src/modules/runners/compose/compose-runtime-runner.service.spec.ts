import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import type {
    ComposeModel,
    ComposeRealizationPlan,
} from '@deployer/contracts-entities'
import { DockerEngine, platformOverlayForPrefix } from '@deployer/docker'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { SwarmComposeRealizer } from '../swarm/swarm-compose-realizer.service'
import { provideTo, run } from '../testing'

import { ComposeRuntimeRunner } from './compose-runtime-runner.service'

import type { RuntimeExecutionInput } from '../runtime-runner.interface'

const composeModel = {
    services: [
        {
            name: 'web',
            image: 'ghcr.io/acme/web:1',
            env: {},
            command: [],
            args: [],
            labels: {},
            dependsOn: [],
            networks: ['default'],
            ports: [],
            mounts: [],
            healthcheck: null,
            profiles: [],
            deploy: {
                replicas: 1,
                updateOrder: 'start-first',
                failureAction: 'rollback',
                constraints: [],
                preferences: [],
            },
            secretRefs: [],
            configRefs: [],
        },
        {
            name: 'worker',
            image: null,
            env: {},
            command: [],
            args: [],
            labels: {},
            dependsOn: [],
            networks: ['default'],
            ports: [],
            mounts: [],
            healthcheck: null,
            profiles: [],
            deploy: {
                replicas: 1,
                updateOrder: 'start-first',
                failureAction: 'rollback',
                constraints: [],
                preferences: [],
            },
            secretRefs: [],
            configRefs: [],
        },
    ],
    networks: {},
    secrets: {},
    configs: {},
    volumes: {},
} as unknown as ComposeModel

const planFor = (model: ComposeModel): ComposeRealizationPlan =>
    ({
        networks: [],
        secrets: [],
        configs: [],
        services: model.services.map((service) => ({
            serviceName: service.name,
            spec: {
                name: `deployer-project-1-${service.name}`,
                image: service.image ?? '',
                networkMode: 'vip',
                networks: service.networks.map((target) => ({
                    target,
                    aliases: [],
                })),
                mounts: service.mounts,
            },
        })),
    }) as unknown as ComposeRealizationPlan

const input = {
    deployment: {
        deploymentId: '0123456789abcdef',
        serviceId: 'service-1',
        projectId: 'project-1',
        environment: 'production',
        deploymentContainerName: null,
        deploymentContainerImage: null,
        healthCheckUrl: null,
    },
    artifact: {
        containerImage: null,
        containerName: null,
        artifactDigest: null,
        artifactSizeBytes: null,
        buildLogsUrl: null,
    },
    healthGateConfig: { maxRetries: 1, retryIntervalMs: 500 },
} satisfies RuntimeExecutionInput

describe('ComposeRuntimeRunner', () => {
    let docker: {
        info: ReturnType<typeof vi.fn>
        images: {
            exists: ReturnType<typeof vi.fn>
            pull: ReturnType<typeof vi.fn>
        }
        networks: { ensureOverlay: ReturnType<typeof vi.fn> }
        swarmServices: {
            inspect: ReturnType<typeof vi.fn>
            listTasks: ReturnType<typeof vi.fn>
        }
    }
    let realizer: {
        parseComposeYaml: ReturnType<typeof vi.fn>
        validateCompatibility: ReturnType<typeof vi.fn>
        realizeCompose: ReturnType<typeof vi.fn>
        executeComposePlan: ReturnType<typeof vi.fn>
    }
    let service: ReturnType<
        typeof provideTo<InstanceType<typeof ComposeRuntimeRunner.live>>
    >

    beforeEach(() => {
        docker = {
            info: vi.fn(() =>
                Effect.succeed({ Swarm: { LocalNodeState: 'active' } })
            ),
            images: {
                exists: vi.fn(() => Effect.succeed(true)),
                pull: vi.fn(() => Effect.void),
            },
            networks: { ensureOverlay: vi.fn(() => Effect.void) },
            swarmServices: {
                inspect: vi.fn((name: string) =>
                    Effect.succeed({
                        ID: `id-${name}`,
                        Version: { Index: 1 },
                        Spec: { Name: name, Labels: {} },
                    })
                ),
                listTasks: vi.fn(() =>
                    Effect.succeed([
                        { ID: 'task-1', Status: { State: 'running' } },
                    ])
                ),
            },
        }
        realizer = {
            parseComposeYaml: vi.fn(() => Effect.succeed(composeModel)),
            validateCompatibility: vi.fn(() => Effect.succeed({ issues: [] })),
            realizeCompose: vi.fn((model: ComposeModel) =>
                Effect.succeed(planFor(model))
            ),
            executeComposePlan: vi.fn(() =>
                Effect.succeed({
                    networks: [],
                    secrets: [],
                    configs: [],
                    createdServices: [
                        'deployer-project-1-web',
                        'deployer-project-1-worker',
                    ],
                    updatedServices: [],
                })
            ),
        }
        service = provideTo(new ComposeRuntimeRunner.live(), (effect) =>
            effect.pipe(
                Effect.provideService(DockerEngine, docker as never),
                Effect.provideService(SwarmComposeRealizer, realizer as never)
            )
        )
    })

    function writeComposeContext(): string {
        const parent = mkdtempSync(path.join('/tmp', 'deployer-compose-ws-'))
        const context = path.join(parent, 'deployment-0123456789abcdef')
        mkdirSync(context, { recursive: true })
        writeFileSync(
            path.join(context, 'docker-compose.yml'),
            'services: {}\n',
            'utf8'
        )
        vi.stubEnv('WORKSPACE_DIR', parent)
        return context
    }

    it('realizes a two-service compose project as a swarm stack (DEPLOY-047)', async () => {
        writeComposeContext()
        try {
            const result = await run(service.executeRuntime(input))

            // Every service exists locally: a build-only one resolves to the tag
            // `docker compose build` produced for this project.
            expect(realizer.executeComposePlan).toHaveBeenCalledOnce()
            const appliedPlan = realizer.executeComposePlan.mock
                .calls[0]?.[0] as ComposeRealizationPlan
            const images = appliedPlan.services.map((entry) => entry.spec.image)
            expect(images).toEqual([
                'ghcr.io/acme/web:1',
                'deployer-0123456789ab-worker',
            ])
            // Both services join the platform overlay, aliased by their compose name,
            // and the node-local `default` network is gone.
            const platformOverlay = platformOverlayForPrefix(
                process.env.DEPLOYER_PREFIX
            )
            for (const entry of appliedPlan.services) {
                expect(entry.spec.networks).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            target: platformOverlay,
                            aliases: [entry.serviceName],
                        }),
                    ])
                )
                expect(
                    entry.spec.networks.some(
                        (network) => network.target === 'default'
                    )
                ).toBe(false)
            }
            expect(result.taskIds).toEqual(['task-1', 'task-1'])
            expect(result.serviceName).toBe('deployer-project-1-web')
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('renders a pod: primary + sidecars on the shared network, config files bind-mounted read-only', async () => {
        const context = writeComposeContext()
        try {
            const podInput = {
                ...input,
                artifact: {
                    ...input.artifact,
                    containerImage: 'redis:7-alpine',
                },
                executorOptions: {
                    environmentVariables: { REDIS_ARGS: '--appendonly yes' },
                },
                runtimeRunnerOptions: {
                    runner: 'docker_compose' as const,
                    sidecars: [
                        {
                            name: 'redis-exporter',
                            image: 'oliver006/redis_exporter:v1.62.0',
                            command: ['/redis_exporter'],
                            env: { REDIS_ADDR: 'redis://127.0.0.1:6379' },
                            memory: '128m',
                        },
                    ],
                    configFiles: [
                        {
                            name: 'redis.conf',
                            target: '/etc/redis/redis.conf',
                            content: 'maxmemory 256mb\n',
                        },
                        {
                            name: 'acl.conf',
                            target: '/etc/redis/acl.conf',
                            content: 'user default on nopass ~* &* +@all\n',
                        },
                    ],
                },
            } satisfies RuntimeExecutionInput

            await run(service.executeRuntime(podInput))

            // The pod is rendered, so no compose file is parsed and the
            // platform-generated model skips the file compatibility scan.
            expect(realizer.parseComposeYaml).not.toHaveBeenCalled()
            expect(realizer.validateCompatibility).not.toHaveBeenCalled()
            expect(realizer.executeComposePlan).toHaveBeenCalledOnce()

            const model = realizer.realizeCompose.mock
                .calls[0]?.[0] as ComposeModel
            expect(model.services.map((entry) => entry.name)).toEqual([
                'primary',
                'redis-exporter',
            ])
            expect(model.services[0]?.image).toBe('redis:7-alpine')
            expect(model.services[0]?.env).toEqual([
                'REDIS_ARGS=--appendonly yes',
            ])
            expect(model.services[1]?.image).toBe(
                'oliver006/redis_exporter:v1.62.0'
            )
            // Sidecars and the primary share the compose network, and every
            // container gets the same read-only file mounts.
            for (const serviceModel of model.services) {
                expect(serviceModel.networks).toEqual(['default'])
                expect(serviceModel.mounts).toHaveLength(2)
                expect(serviceModel.mounts).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            type: 'bind',
                            target: '/etc/redis/redis.conf',
                            readOnly: true,
                        }),
                        expect.objectContaining({
                            type: 'bind',
                            target: '/etc/redis/acl.conf',
                            readOnly: true,
                        }),
                    ])
                )
            }
            const redisConfig = model.services[0]?.mounts.find(
                (mount) => mount.target === '/etc/redis/redis.conf'
            )
            expect(redisConfig?.source.startsWith(context)).toBe(true)
            expect(readFileSync(redisConfig?.source ?? '', 'utf8')).toBe(
                'maxmemory 256mb\n'
            )

            // Local images only: the runner checks existence, it never pulls.
            const checkedImages = docker.images.exists.mock.calls.map(
                (call) => call[0]
            )
            expect(checkedImages).toEqual(
                expect.arrayContaining([
                    'redis:7-alpine',
                    'oliver006/redis_exporter:v1.62.0',
                ])
            )

            const appliedPlan = realizer.executeComposePlan.mock
                .calls[0]?.[0] as ComposeRealizationPlan
            const platformOverlay = platformOverlayForPrefix(
                process.env.DEPLOYER_PREFIX
            )
            for (const entry of appliedPlan.services) {
                expect(entry.spec.mounts).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            type: 'bind',
                            target: '/etc/redis/redis.conf',
                            readOnly: true,
                        }),
                    ])
                )
                expect(entry.spec.networks).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            target: platformOverlay,
                            aliases: [entry.serviceName],
                        }),
                    ])
                )
            }
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('fails naming the missing sidecar image instead of pulling it', async () => {
        writeComposeContext()
        docker.images.exists.mockImplementation((image: string) =>
            Effect.succeed(image === 'redis:7-alpine')
        )
        try {
            const failure = await run(
                Effect.flip(
                    service.executeRuntime({
                        ...input,
                        artifact: {
                            ...input.artifact,
                            containerImage: 'redis:7-alpine',
                        },
                        runtimeRunnerOptions: {
                            runner: 'docker_compose',
                            sidecars: [
                                {
                                    name: 'redis-exporter',
                                    image: 'missing/exporter:1',
                                },
                            ],
                        },
                    })
                )
            )
            expect(failure).toBeInstanceOf(RuntimeInvalid)
            expect((failure as RuntimeInvalid).reason).toMatch(
                /Compose service 'redis-exporter' has no image: expected 'missing\/exporter:1'/
            )
            expect(realizer.executeComposePlan).not.toHaveBeenCalled()
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('fails naming the missing image when a build-only service was not built', async () => {
        writeComposeContext()
        docker.images.exists.mockImplementation((image: string) =>
            Effect.succeed(!image.startsWith('deployer-'))
        )

        try {
            const failure = await run(
                Effect.flip(service.executeRuntime(input))
            )
            expect(failure).toBeInstanceOf(RuntimeInvalid)
            expect((failure as RuntimeInvalid).reason).toMatch(
                /Compose service 'worker' has no image: expected 'deployer-0123456789ab-worker'/
            )
            expect(realizer.executeComposePlan).not.toHaveBeenCalled()
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('refuses to realize when the checkout is gone, naming the path', async () => {
        vi.stubEnv('WORKSPACE_DIR', '/nonexistent')
        try {
            const failure = await run(
                Effect.flip(service.executeRuntime(input))
            )
            expect((failure as RuntimeInvalid).reason).toMatch(
                /Compose file not found in \/nonexistent\/deployment-0123456789abcdef/
            )
        } finally {
            vi.unstubAllEnvs()
        }
    })

    it('rejects a compose bind mount outside the allowlist before realizing the stack', async () => {
        writeComposeContext()
        const firstService = composeModel.services[0]
        if (firstService === undefined) throw new Error('missing web service')
        realizer.parseComposeYaml.mockReturnValueOnce(
            Effect.succeed({
                ...composeModel,
                services: [
                    {
                        ...firstService,
                        mounts: [
                            {
                                type: 'bind',
                                source: '/etc',
                                target: '/host-etc',
                                readOnly: true,
                            },
                        ],
                    },
                ],
            } satisfies ComposeModel)
        )
        try {
            const failure = await run(
                Effect.flip(service.executeRuntime(input))
            )
            expect(failure).toBeInstanceOf(RuntimeInvalid)
            expect((failure as RuntimeInvalid).reason).toMatch(/allowlist/)
            expect(realizer.executeComposePlan).not.toHaveBeenCalled()
        } finally {
            vi.unstubAllEnvs()
        }
    })
})
