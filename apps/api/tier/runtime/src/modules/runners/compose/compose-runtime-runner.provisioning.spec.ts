import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import path from 'node:path'

import { Effect } from 'effect'
import { afterEach, describe, expect, it, vi } from 'vitest'

import type {
    ComposeModel,
    ComposeRealizationPlan,
} from '@deployer/contracts-entities'
import { DockerEngine } from '@deployer/docker'

import { RuntimeInvalid } from '../../../core/runtime.errors'
import { RunnerEnvPort } from '../runners.ports'
import { SwarmComposeRealizer } from '../swarm/swarm-compose-realizer.service'
import { provideTo, run } from '../testing'

import { ComposeRuntimeRunner } from './compose-runtime-runner.service'
import { resolveLocalComposeMode } from './local-compose-realizer'

import type { RuntimeExecutionInput } from '../runtime-runner.interface'

const composeService = (overrides: Record<string, unknown> = {}) => ({
    name: 'web',
    image: 'nginx:alpine',
    env: ['NODE_ENV=production', 'DEPLOYER_RUNTIME_TOKEN=secret'],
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
        restartCondition: 'any',
    },
    secretRefs: [],
    configRefs: [],
    ...overrides,
})

const model = {
    services: [composeService()],
    networks: {},
    secrets: {},
    configs: {},
    volumes: {},
} as unknown as ComposeModel

const planFor = (value: ComposeModel): ComposeRealizationPlan =>
    ({
        networks: [],
        secrets: [],
        configs: [],
        services: value.services.map((service) => ({
            serviceName: service.name,
            spec: {
                name: `deployer-project-1-${service.name}`,
                image: service.image ?? '',
                networkMode: 'vip',
                networks: [],
                mounts: service.mounts,
                labels: {},
                env: service.env,
                command: [],
                args: [],
                containerLabels: {},
                placementPreferences: [],
                placementConstraints: [],
                resourcesLimits: {},
                resourcesReservations: {},
                healthcheck: null,
                updateConfig: {
                    parallelism: 1,
                    delayMs: 0,
                    order: 'start-first',
                    failureAction: 'rollback',
                },
                endpointPorts: [],
                endpointMode: 'vip',
                stopGracePeriodSeconds: 30,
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
    healthGateConfig: { maxRetries: 1, retryIntervalMs: 1 },
} satisfies RuntimeExecutionInput

function envOf(values: Record<string, string>) {
    return {
        get: (key: string) => values[key],
    } as never
}

function makeDocker() {
    const created: Record<string, unknown>[] = []
    const containers = {
        info: vi.fn(() =>
            Effect.succeed({ Swarm: { LocalNodeState: 'active' } })
        ),
        images: {
            exists: vi.fn(() => Effect.succeed(true)),
            pull: vi.fn(() => Effect.void),
        },
        networks: {
            ensureOverlay: vi.fn(() => Effect.void),
            attachContainer: vi.fn(() => Effect.void),
        },
        swarmServices: {
            inspect: vi.fn((name: string) =>
                Effect.succeed({
                    ID: `id-${name}`,
                    Version: { Index: 1 },
                    Spec: { Name: name, Labels: {} },
                })
            ),
            listTasks: vi.fn(() =>
                Effect.succeed([{ ID: 'task-1', Status: { State: 'running' } }])
            ),
        },
        containers: {
            list: vi.fn(() => Effect.succeed([])),
            remove: vi.fn(() => Effect.void),
            create: vi.fn((options: Record<string, unknown>) => {
                created.push(options)
                return Effect.succeed({
                    id: `container-${String(created.length)}`,
                })
            }),
            start: vi.fn(() => Effect.void),
            isHealthy: vi.fn(() => Effect.succeed(true)),
        },
    }
    return { docker: containers, created }
}

function makeRealizer() {
    const parsedModels: ComposeModel[] = []
    let plan: ComposeRealizationPlan | null = null
    const realizer = {
        parseComposeYaml: vi.fn((_yamlText: string) => {
            return Effect.succeed(model)
        }),
        validateCompatibility: vi.fn((_value: ComposeModel) =>
            Effect.succeed({ issues: [] })
        ),
        realizeCompose: vi.fn(
            (value: ComposeModel, _context: unknown, _options?: unknown) => {
                parsedModels.push(value)
                plan = planFor(value)
                return Effect.succeed(plan)
            }
        ),
        executeComposePlan: vi.fn((value: ComposeRealizationPlan) => {
            plan = value
            return Effect.succeed({
                networks: [],
                secrets: [],
                configs: [],
                createdServices: value.services.map((entry) => entry.spec.name),
                updatedServices: [],
            })
        }),
    }
    return { realizer, parsedModels, plan: () => plan }
}

function writeComposeContext(): string {
    const parent = mkdtempSync(path.join('/tmp', 'deployer-compose-ws-'))
    const context = path.join(parent, 'deployment-0123456789abcdef')
    mkdirSync(context, { recursive: true })
    writeFileSync(path.join(context, 'docker-compose.yml'), 'services: {}\n')
    vi.stubEnv('WORKSPACE_DIR', parent)
    return context
}

function makeService(
    docker: unknown,
    realizer: unknown,
    env: Record<string, string>
) {
    return provideTo(
        new ComposeRuntimeRunner.live(),
        (effect) =>
            effect.pipe(
                Effect.provideService(DockerEngine, docker as never),
                Effect.provideService(SwarmComposeRealizer, realizer as never),
                Effect.provideService(RunnerEnvPort, envOf(env))
            ) as Effect.Effect<unknown>
    )
}

afterEach(() => {
    vi.unstubAllEnvs()
})

describe('ComposeRuntimeRunner runtime door + hardening', () => {
    it('refuses an unknown DEPLOYER_COMPOSE_MODE naming allowed values', async () => {
        vi.stubEnv('DEPLOYER_COMPOSE_MODE', 'cloud')
        const { docker } = makeDocker()
        const { realizer } = makeRealizer()
        const service = provideTo(
            new ComposeRuntimeRunner.live(),
            (effect) =>
                effect.pipe(
                    Effect.provideService(DockerEngine, docker as never),
                    Effect.provideService(
                        SwarmComposeRealizer,
                        realizer as never
                    ),
                    Effect.provideService(RunnerEnvPort, envOf({}))
                ) as Effect.Effect<unknown>
        )
        await expect(run(service.executeRuntime(input))).rejects.toBeInstanceOf(
            RuntimeInvalid
        )
        await expect(
            Effect.runPromise(resolveLocalComposeMode(null))
        ).rejects.toThrow(/auto, local, swarm/)
    })

    it('filters DEPLOYER_RUNTIME_* from pod mode env when the door is disabled', async () => {
        const { docker } = makeDocker()
        const { realizer, parsedModels } = makeRealizer()
        const service = makeService(docker, realizer, {
            NODE_AGENT_RUNTIME_ENABLED: 'false',
        })
        await run(
            service.executeRuntime({
                ...input,
                artifact: {
                    ...input.artifact,
                    containerImage: 'redis:7-alpine',
                },
                executorOptions: {
                    environmentVariables: {
                        REDIS_ARGS: '--appendonly yes',
                        DEPLOYER_RUNTIME_TOKEN: 'minted-secret',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
                runtimeRunnerOptions: {
                    runner: 'docker_compose' as const,
                    sidecars: [
                        {
                            name: 'sidecar',
                            image: 'busybox:1.36',
                            env: {
                                SIDE: 'ok',
                                DEPLOYER_RUNTIME_TOKEN: 'minted-secret',
                            },
                        },
                    ],
                },
            })
        )
        expect(parsedModels).toHaveLength(1)
        const primary = parsedModels[0]?.services.find(
            (entry) => entry.name === 'primary'
        )
        const sidecar = parsedModels[0]?.services.find(
            (entry) => entry.name === 'sidecar'
        )
        expect(primary?.env).toEqual(['REDIS_ARGS=--appendonly yes'])
        expect(sidecar?.env).toEqual(['SIDE=ok'])
        const applied = realizer.executeComposePlan.mock.calls[0]?.[0]
        if (applied === undefined) throw new Error('compose plan not applied')
        for (const entry of applied.services) {
            expect(
                entry.spec.mounts.some(
                    (mount) => mount.target === '/run/deployer-runtime'
                )
            ).toBe(false)
        }
    })

    it('mounts the dedicated runtime volume, aligns group_add and applies hardening when enabled', async () => {
        writeComposeContext()
        const { docker } = makeDocker()
        const { realizer, parsedModels } = makeRealizer()
        const service = makeService(docker, realizer, {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            NODE_AGENT_SOCKET_UID: '1000',
            NODE_AGENT_SOCKET_GID: '2000',
        })
        await run(
            service.executeRuntime({
                ...input,
                executorOptions: {
                    environmentVariables: {
                        DEPLOYER_RUNTIME_TOKEN: 'minted-secret',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
            })
        )
        const applied = realizer.executeComposePlan.mock.calls[0]?.[0]
        if (applied === undefined) throw new Error('compose plan not applied')
        const spec = applied.services[0]?.spec
        expect(spec).toMatchObject({
            user: '1000:2000',
            groups: ['2000'],
            readOnlyRootfs: true,
            capabilitiesDrop: ['ALL'],
        })
        expect(spec?.mounts).toContainEqual({
            type: 'volume',
            source: 'deployer-node-runtime',
            target: '/run/deployer-runtime',
            readOnly: false,
        })
        expect(parsedModels[0]?.services[0]?.env).toContain(
            'DEPLOYER_RUNTIME_TOKEN=secret'
        )
    })

    it('retains the trusted token-directory mount and token-file env in the swarm plan', async () => {
        writeComposeContext()
        const { docker } = makeDocker()
        const { realizer, parsedModels } = makeRealizer()
        const tokenSource =
            '/var/lib/deployer/runtime-tokens/0123456789abcdef/service-1'
        realizer.parseComposeYaml.mockReturnValueOnce(
            Effect.succeed({
                ...model,
                services: [
                    composeService({
                        mounts: [
                            {
                                type: 'bind',
                                source: '/srv/user',
                                target: '/run/deployer-runtime',
                                readOnly: true,
                            },
                            {
                                type: 'bind',
                                source: '/srv/evil',
                                target: '/run/deployer-runtime-token',
                                readOnly: true,
                            },
                        ],
                    }),
                ],
            } as unknown as ComposeModel)
        )
        const service = makeService(docker, realizer, {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
        })
        await run(
            service.executeRuntime({
                ...input,
                deployment: {
                    ...input.deployment,
                    mounts: [
                        {
                            type: 'bind',
                            source: tokenSource,
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                    ],
                },
                executorOptions: {
                    environmentVariables: {
                        NODE_ENV: 'production',
                        DEPLOYER_RUNTIME_TOKEN: 'minted-secret',
                        DEPLOYER_RUNTIME_TOKEN_FILE:
                            '/run/deployer-runtime-token/token',
                        DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                            '/run/deployer-runtime-token/token.previous',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                        DEPLOYER_PLATFORM: 'deployer',
                    },
                },
            })
        )
        const validated = realizer.validateCompatibility.mock.calls[0]![0]
        expect(validated.services[0]?.mounts).toEqual([])
        const parsed = parsedModels[0]?.services[0]
        expect(parsed?.env).toEqual(
            expect.arrayContaining([
                'NODE_ENV=production',
                'DEPLOYER_RUNTIME_TOKEN=secret',
                'DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token',
                'DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS=/run/deployer-runtime-token/token.previous',
            ])
        )
        expect(parsed?.mounts).toContainEqual({
            type: 'bind',
            source: tokenSource,
            target: '/run/deployer-runtime-token',
            readOnly: true,
        })
        const applied = realizer.executeComposePlan.mock.calls[0]?.[0]
        if (applied === undefined) throw new Error('compose plan not applied')
        const spec = applied.services[0]?.spec
        expect(spec?.mounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    type: 'volume',
                    source: 'deployer-node-runtime',
                    target: '/run/deployer-runtime',
                }),
                expect.objectContaining({
                    type: 'bind',
                    source: tokenSource,
                    target: '/run/deployer-runtime-token',
                    readOnly: true,
                }),
            ])
        )
        expect(spec?.mounts.some((mount) => mount.source === '/srv/evil')).toBe(
            false
        )
        expect(spec?.mounts.some((mount) => mount.source === '/srv/user')).toBe(
            false
        )
        expect(spec?.env).toEqual(
            expect.arrayContaining([
                'DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token',
            ])
        )
    })

    it('local compose mode mounts the trusted token directory beside the runtime volume', async () => {
        vi.stubEnv('DEPLOYER_COMPOSE_MODE', 'local')
        writeComposeContext()
        const { docker, created } = makeDocker()
        const { realizer } = makeRealizer()
        realizer.parseComposeYaml.mockReturnValueOnce(Effect.succeed(model))
        const tokenSource =
            '/var/lib/deployer/runtime-tokens/0123456789abcdef/service-1'
        const service = makeService(docker, realizer, {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            DEPLOYER_RUNTIME_TOKEN_DIR: '/var/lib/deployer/runtime-tokens',
        })
        await run(
            service.executeRuntime({
                ...input,
                deployment: {
                    ...input.deployment,
                    mounts: [
                        {
                            type: 'bind',
                            source: tokenSource,
                            target: '/run/deployer-runtime-token',
                            readOnly: true,
                        },
                    ],
                },
                executorOptions: {
                    environmentVariables: {
                        NODE_ENV: 'production',
                        DEPLOYER_RUNTIME_TOKEN_FILE:
                            '/run/deployer-runtime-token/token',
                        DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS:
                            '/run/deployer-runtime-token/token.previous',
                        DEPLOYER_RUNTIME_SOCKET:
                            '/run/deployer-runtime/runtime.sock',
                    },
                },
            })
        )
        expect(created).toHaveLength(1)
        const body = created[0] as {
            Env?: string[]
            HostConfig?: { Mounts?: Record<string, unknown>[] }
        }
        expect(body.Env).toEqual(
            expect.arrayContaining([
                'DEPLOYER_RUNTIME_TOKEN_FILE=/run/deployer-runtime-token/token',
                'DEPLOYER_RUNTIME_TOKEN_FILE_PREVIOUS=/run/deployer-runtime-token/token.previous',
            ])
        )
        expect(body.HostConfig?.Mounts).toEqual(
            expect.arrayContaining([
                expect.objectContaining({
                    Type: 'volume',
                    Source: 'deployer-node-runtime',
                    Target: '/run/deployer-runtime',
                }),
                expect.objectContaining({
                    Type: 'bind',
                    Source: tokenSource,
                    Target: '/run/deployer-runtime-token',
                    ReadOnly: true,
                }),
            ])
        )
    })

    it('local compose mode applies hardening, runtime volume, group_add and env filtering', async () => {
        vi.stubEnv('DEPLOYER_COMPOSE_MODE', 'local')
        writeComposeContext()
        const { docker, created } = makeDocker()
        const { realizer } = makeRealizer()
        realizer.parseComposeYaml.mockReturnValueOnce(Effect.succeed(model))
        const service = makeService(docker, realizer, {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_RUNTIME_SOCKET: '/run/deployer-runtime/runtime.sock',
            NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-runtime',
            NODE_AGENT_SOCKET_UID: '1000',
            NODE_AGENT_SOCKET_GID: '2000',
        })
        await run(service.executeRuntime(input))
        expect(created).toHaveLength(1)
        const body = created[0] as {
            Env?: string[]
            HostConfig?: Record<string, unknown>
        }
        expect(body.Env).toContain('NODE_ENV=production')
        expect(body.Env).toContain('DEPLOYER_RUNTIME_TOKEN=secret')
        expect(body.HostConfig).toMatchObject({
            User: '1000:2000',
            CapDrop: ['ALL'],
            SecurityOpt: ['no-new-privileges:true'],
            ReadonlyRootfs: true,
            GroupAdd: ['2000'],
            LogConfig: {
                Type: 'json-file',
                Config: { 'max-size': '10m', 'max-file': '5' },
            },
        })
        expect(body.HostConfig?.Mounts).toContainEqual({
            Type: 'volume',
            Source: 'deployer-node-runtime',
            Target: '/run/deployer-runtime',
            ReadOnly: false,
        })
    })

    it('refuses invalid or root runtime ownership before creating any container', async () => {
        vi.stubEnv('DEPLOYER_COMPOSE_MODE', 'local')
        writeComposeContext()
        const { docker, created } = makeDocker()
        const { realizer } = makeRealizer()
        const service = makeService(docker, realizer, {
            NODE_AGENT_RUNTIME_ENABLED: 'true',
            NODE_AGENT_SOCKET_UID: '0',
            NODE_AGENT_SOCKET_GID: '0',
        })
        await expect(run(service.executeRuntime(input))).rejects.toBeInstanceOf(
            RuntimeInvalid
        )
        expect(created).toHaveLength(0)
    })
})
