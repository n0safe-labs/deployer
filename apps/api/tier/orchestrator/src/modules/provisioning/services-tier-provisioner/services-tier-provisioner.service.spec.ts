import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { toDockerServiceSpec } from '@deployer/docker'
import type { DockerEngineShape } from '@deployer/docker'
import type { NodeDoorClient, NodeDoorStatus } from '@deployer/mesh-client'

import { testEnvService } from '../../../test-support/env'

import {
    planTierReplicas,
    ServicesTierProvisioner,
    tierReplicaFlags,
    tierRuntimeDoorProvisioning,
    type TierImageOverrides,
    type TierVersionOverrides,
} from './services-tier-provisioner.service'

const IMAGES = {
    DEPLOYER_BFF_IMAGE: 'svc-bff:t',
    DEPLOYER_SVC_ORCHESTRATOR_IMAGE: 'svc-orchestrator:t',
    DEPLOYER_SVC_HEALTH_IMAGE: 'svc-health:t',
    DEPLOYER_SVC_IDENTITY_IMAGE: 'svc-identity:t',
    DEPLOYER_SVC_PROJECT_IMAGE: 'svc-project:t',
    DEPLOYER_SVC_FLEET_IMAGE: 'svc-fleet:t',
    DEPLOYER_SVC_RUNTIME_IMAGE: 'svc-runtime:t',
}

type CreatedSpec = {
    Name: string
    Mode: { Replicated: { Replicas: number } }
    TaskTemplate: {
        ContainerSpec: {
            Env: string[]
            Image: string
            Mounts?: {
                Type: string
                Source: string
                Target: string
                ReadOnly: boolean
            }[]
            HealthCheck?: {
                Test?: string[]
                Interval?: number
                Timeout?: number
                Retries?: number
                StartPeriod?: number
            }
        }
    }
    UpdateConfig?: {
        Parallelism?: number
        Delay?: number
        Order?: string
        FailureAction?: string
    }
}

/**
 * Run `run` with exactly these HA flags in `process.env`.
 *
 * The tier provisioner forwards these keys verbatim, and the shared env schema does not declare them yet, so their
 * only source is the process environment. The restore keeps one test's flags out of the next.
 */
async function withProcessEnv<T>(
    values: Record<string, string | undefined>,
    run: () => Promise<T>
): Promise<T> {
    const saved = new Map<string, string | undefined>()
    for (const [key, value] of Object.entries(values)) {
        saved.set(key, process.env[key])
        if (value === undefined) Reflect.deleteProperty(process.env, key)
        else process.env[key] = value
    }
    try {
        return await run()
    } finally {
        for (const [key, value] of saved) {
            // Keys are saved above, verbatim.
            if (value === undefined) Reflect.deleteProperty(process.env, key)
            else process.env[key] = value
        }
    }
}

/** A door that answers once with `status`, or not at all (null) — the two states the provisioner must handle. */
const doorWith = (status: NodeDoorStatus | null): NodeDoorClient =>
    ({ status: () => Promise.resolve(status) }) as unknown as NodeDoorClient

/** The provisioner with its door replaced: a test has no agent socket to dial. */
class TestTier extends ServicesTierProvisioner.live {
    constructor(
        env: ConstructorParameters<typeof ServicesTierProvisioner.live>[0],
        docker: DockerEngineShape,
        private readonly door_: NodeDoorClient
    ) {
        super(env, docker)
    }

    protected override door(): NodeDoorClient {
        return this.door_
    }
}

async function schedule(
    env: Record<string, string>,
    managedWeb: boolean | null = null,
    status: NodeDoorStatus | null = null,
    imageOverrides: TierImageOverrides = {},
    versionOverrides: TierVersionOverrides = {}
) {
    const created: CreatedSpec[] = []
    // The engine's `reconcile` takes the platform's spec; the Docker spec it becomes is what the
    // assertions read, so the mapper runs for real.
    const docker = {
        networks: { ensureOverlay: () => Effect.void },
        swarmServices: {
            reconcile: (input: Parameters<typeof toDockerServiceSpec>[0]) =>
                Effect.sync(() => {
                    created.push(
                        toDockerServiceSpec(input) as unknown as CreatedSpec
                    )
                }),
        },
    }
    const tier = new TestTier(
        testEnvService({
            ...IMAGES,
            ...env,
        }),
        docker as unknown as DockerEngineShape,
        doorWith(status)
    )
    // The first provision asks the agent for its address, once.
    const apps = await tier.ensureTier(
        managedWeb,
        imageOverrides,
        versionOverrides
    )
    const envOf = (name: string): string[] => {
        const spec = created.find((s) => s.Name === name)
        if (spec === undefined)
            throw new Error(`service ${name} was not created`)
        return spec.TaskTemplate.ContainerSpec.Env
    }
    return { apps, created, envOf }
}

describe('ServicesTierProvisioner', () => {
    it('schedules the services, then the BFF last, from the configured images', async () => {
        const { apps, created } = await schedule({})

        expect(apps.map((a) => a.name)).toEqual([
            // The boot authority is NOT here: it runs under compose and owns this
            // convergence, so scheduling itself would create a second instance.
            'svc-health',
            'svc-identity',
            'svc-project',
            'svc-fleet',
            'svc-runtime',
            'svc-bff',
        ])
        expect(created[0]?.TaskTemplate.ContainerSpec.Image).toBe(
            'svc-health:t'
        )
        expect(created.at(-1)?.TaskTemplate.ContainerSpec.Image).toBe(
            'svc-bff:t'
        )
    })

    it('refuses an app with no image tag, naming it', async () => {
        await expect(
            schedule({ DEPLOYER_SVC_FLEET_IMAGE: '' })
        ).rejects.toThrow(/svc-fleet/)
    })

    describe('every app is health-checked and rolled forward', () => {
        const NANOS_PER_MS = 1_000_000

        it("health-checks the app's OWN liveness on its own port, not the tier's readiness", async () => {
            const { apps, created } = await schedule({})

            for (const app of apps) {
                const healthCheck = created.find((s) => s.Name === app.name)
                    ?.TaskTemplate.ContainerSpec.HealthCheck
                expect(healthCheck).toEqual({
                    Test: [
                        'CMD',
                        'wget',
                        '--no-verbose',
                        '--tries=1',
                        '--spider',
                        `http://127.0.0.1:${String(app.port)}/health`,
                    ],
                    Interval: 10_000 * NANOS_PER_MS,
                    Timeout: 5_000 * NANOS_PER_MS,
                    Retries: 3,
                    StartPeriod: 30_000 * NANOS_PER_MS,
                })
            }
        })

        it('updates start-first with a rollback, one task at a time', async () => {
            const { created } = await schedule({})

            for (const spec of created) {
                expect(spec.UpdateConfig).toEqual({
                    Parallelism: 1,
                    Delay: 0,
                    Order: 'start-first',
                    FailureAction: 'rollback',
                })
            }
        })
    })

    describe('environment every app inherits (a swarm task inherits nothing)', () => {
        it('forwards the internal app URL and the API target', async () => {
            const { envOf } = await schedule({})
            const env = envOf('svc-bff')

            expect(env).toContain('APP_URL=http://deployer-managed-web:3000')
            expect(env).toContain('DEPLOYER_API_TARGET=svc-bff')
        })

        it('forwards the tenant prefix and derives every origin from it', async () => {
            const { apps, envOf } = await schedule({ DEPLOYER_PREFIX: 'acme' })
            const env = envOf('svc-bff-acme')

            expect(apps.at(-1)?.name).toBe('svc-bff-acme')
            expect(env).toContain('DEPLOYER_PREFIX=acme')
            expect(env).toContain('AUTH_BASE_DOMAIN=.acme.deployer.localhost')
            expect(env).toContain(
                'APP_URL=http://deployer-managed-web-acme:3000'
            )
        })

        it('omits DEPLOYER_PREFIX on an unprefixed install', async () => {
            const { envOf } = await schedule({})
            expect(
                envOf('svc-bff').some((entry) =>
                    entry.startsWith('DEPLOYER_PREFIX=')
                )
            ).toBe(false)
        })

        it('forwards the direct-proxy image tag with the other supervised images', async () => {
            const { envOf } = await schedule({
                DEPLOYER_DIRECT_PROXY_IMAGE: 'proxy:t',
                NODE_AGENT_IMAGE: 'agent:t',
            })
            expect(envOf('svc-bff')).toEqual(
                expect.arrayContaining([
                    'DEPLOYER_DIRECT_PROXY_IMAGE=proxy:t',
                    'NODE_AGENT_IMAGE=agent:t',
                ])
            )
        })
    })

    describe("the node's mesh address (what a replica advertises)", () => {
        const advertised = (env: string[]) =>
            env.find((entry) => entry.startsWith('MESH_ADVERTISE_URL='))

        it("gives every app the agent's host on its own port", async () => {
            const { apps, envOf } = await schedule({}, null, {
                advertiseAddress: 'ws://10.0.0.7:3106/mesh/ws',
            } as unknown as NodeDoorStatus)

            for (const app of apps) {
                expect(advertised(envOf(app.name))).toBe(
                    `MESH_ADVERTISE_URL=ws://10.0.0.7:${String(app.port)}/mesh/ws`
                )
            }
        })

        it('omits the variable when the agent is silent, and still schedules the tier', async () => {
            const { apps, envOf } = await schedule({})

            expect(apps).toHaveLength(6)
            expect(advertised(envOf('svc-bff'))).toBeUndefined()
        })
    })

    describe('the dashboard decision', () => {
        const flags = (env: string[]) =>
            env.filter((entry) => entry.startsWith('MANAGED_WEB_APP_'))

        it("the wizard's `managed` answer enables it AND clears EXTERNAL (EXTERNAL short-circuits ENABLED)", async () => {
            const { envOf } = await schedule(
                { MANAGED_WEB_APP_EXTERNAL: 'true' },
                true
            )
            expect(flags(envOf('svc-bff'))).toEqual([
                'MANAGED_WEB_APP_ENABLED=true',
                'MANAGED_WEB_APP_EXTERNAL=false',
            ])
        })

        it("the wizard's `api-only` answer disables it and keeps the deployment's EXTERNAL value", async () => {
            const { envOf } = await schedule(
                { MANAGED_WEB_APP_EXTERNAL: 'true' },
                false
            )
            expect(flags(envOf('svc-bff'))).toEqual([
                'MANAGED_WEB_APP_ENABLED=false',
                'MANAGED_WEB_APP_EXTERNAL=true',
            ])
        })

        it("without an answer the deployment's own env values are forwarded untouched", async () => {
            const { envOf } = await schedule(
                {
                    MANAGED_WEB_APP_ENABLED: 'true',
                    MANAGED_WEB_APP_EXTERNAL: 'false',
                },
                null
            )
            expect(flags(envOf('svc-bff'))).toEqual([
                'MANAGED_WEB_APP_ENABLED=true',
                'MANAGED_WEB_APP_EXTERNAL=false',
            ])
        })

        it("without an answer, the deployment's defaults are forwarded explicitly", async () => {
            const { envOf } = await schedule({}, null)
            // The shared schema gives BOTH flags defaults, so a supervised tier is
            // told the same answer the BFF's own schema would have produced.
            expect(flags(envOf('svc-bff'))).toEqual([
                'MANAGED_WEB_APP_ENABLED=true',
                'MANAGED_WEB_APP_EXTERNAL=false',
            ])
        })
    })

    describe('replica policy', () => {
        const replicaCounts = (created: CreatedSpec[]) =>
            Object.fromEntries(
                created.map((spec) => [
                    spec.Name,
                    spec.Mode.Replicated.Replicas,
                ])
            )

        it('runs one replica per app on a single-node install', async () => {
            const { created } = await withProcessEnv(
                {
                    DEPLOYER_TIER_HA: undefined,
                    DEPLOYER_TIER_STATELESS_REPLICAS: undefined,
                    DEPLOYER_TIER_STATEFUL_REPLICAS: undefined,
                    DEPLOYER_SSE_FANOUT: undefined,
                },
                () => schedule({})
            )

            expect(replicaCounts(created)).toEqual({
                'svc-health': 1,
                'svc-identity': 1,
                'svc-project': 1,
                'svc-fleet': 1,
                'svc-runtime': 1,
                'svc-bff': 1,
            })
        })

        it('scales stateless apps under HA, and keeps SSE apps at one without Redis fan-out', async () => {
            const { created } = await withProcessEnv(
                {
                    DEPLOYER_TIER_HA: 'true',
                    DEPLOYER_TIER_STATELESS_REPLICAS: '3',
                    DEPLOYER_TIER_STATEFUL_REPLICAS: '2',
                    DEPLOYER_SSE_FANOUT: undefined,
                },
                () => schedule({})
            )

            expect(replicaCounts(created)).toEqual({
                'svc-health': 3,
                'svc-identity': 3,
                'svc-project': 3,
                'svc-fleet': 1,
                'svc-runtime': 1,
                'svc-bff': 1,
            })
        })

        it('scales the SSE apps only when the operator wired Redis fan-out', async () => {
            const { created } = await withProcessEnv(
                {
                    DEPLOYER_TIER_HA: 'true',
                    DEPLOYER_TIER_STATELESS_REPLICAS: '2',
                    DEPLOYER_TIER_STATEFUL_REPLICAS: '3',
                    DEPLOYER_SSE_FANOUT: 'redis',
                },
                () => schedule({})
            )

            expect(replicaCounts(created)).toEqual({
                'svc-health': 2,
                'svc-identity': 2,
                'svc-project': 2,
                'svc-fleet': 3,
                'svc-runtime': 3,
                'svc-bff': 3,
            })
        })

        it('is a pure decision: no HA means one replica even with counts configured', () => {
            expect(
                planTierReplicas('health', {
                    ha: false,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'redis',
                })
            ).toBe(1)
            expect(
                planTierReplicas('bff', {
                    ha: true,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'local',
                })
            ).toBe(1)
            // An unknown name is treated as stateful: conservative.
            expect(
                planTierReplicas('mystery', {
                    ha: true,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'redis',
                })
            ).toBe(4)
        })

        it('reads the flags with single-node defaults and tolerates a malformed count', () => {
            expect(tierReplicaFlags({})).toEqual({
                ha: false,
                statelessReplicas: 2,
                statefulReplicas: 2,
                sseFanout: 'local',
            })
            expect(
                tierReplicaFlags({
                    DEPLOYER_TIER_HA: 'yes',
                    DEPLOYER_TIER_STATELESS_REPLICAS: 'not-a-number',
                    DEPLOYER_TIER_STATEFUL_REPLICAS: '0',
                    DEPLOYER_SSE_FANOUT: 'REDIS',
                })
            ).toEqual({
                ha: true,
                statelessReplicas: 2,
                statefulReplicas: 2,
                sseFanout: 'redis',
            })
        })
    })

    describe('HA and shared-limiter environment', () => {
        const relevantEnv = (env: string[]) =>
            env.filter(
                (entry) =>
                    entry.startsWith('DEPLOYER_TIER_HA=') ||
                    entry.startsWith('DEPLOYER_SSE_FANOUT=') ||
                    entry.startsWith('REDIS_URL=') ||
                    entry.startsWith('RATE_LIMIT_STORE=')
            )

        it('forwards the HA flags and the shared Redis URL to EVERY app', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    DEPLOYER_TIER_HA: 'true',
                    DEPLOYER_SSE_FANOUT: 'redis',
                    DEPLOYER_RATE_LIMIT_REDIS_URL:
                        'redis://redis.internal:6379',
                    REDIS_URL: undefined,
                },
                () => schedule({})
            )

            for (const app of apps) {
                expect(relevantEnv(envOf(app.name))).toEqual([
                    'DEPLOYER_TIER_HA=true',
                    'DEPLOYER_SSE_FANOUT=redis',
                    'REDIS_URL=redis://redis.internal:6379',
                    'RATE_LIMIT_STORE=redis',
                ])
            }
        })

        it('prefers DEPLOYER_RATE_LIMIT_REDIS_URL over a generic REDIS_URL', async () => {
            const { envOf } = await withProcessEnv(
                {
                    DEPLOYER_RATE_LIMIT_REDIS_URL: 'redis://preferred:6379',
                    REDIS_URL: 'redis://generic:6379',
                },
                () => schedule({})
            )

            const env = envOf('svc-bff')
            expect(env).toContain('REDIS_URL=redis://preferred:6379')
            expect(env).not.toContain('REDIS_URL=redis://generic:6379')
            expect(env).toContain('RATE_LIMIT_STORE=redis')
        })

        it('falls back to REDIS_URL and forwards nothing when the values are empty', async () => {
            const fallback = await withProcessEnv(
                {
                    DEPLOYER_RATE_LIMIT_REDIS_URL: undefined,
                    REDIS_URL: 'redis://generic:6379',
                },
                () => schedule({})
            )
            expect(fallback.envOf('svc-bff')).toContain(
                'REDIS_URL=redis://generic:6379'
            )

            const empty = await withProcessEnv(
                {
                    DEPLOYER_TIER_HA: '',
                    DEPLOYER_SSE_FANOUT: '',
                    DEPLOYER_RATE_LIMIT_REDIS_URL: '',
                    REDIS_URL: '',
                },
                () => schedule({})
            )
            expect(relevantEnv(empty.envOf('svc-bff'))).toEqual([])
            expect(empty.envOf('svc-bff')).not.toContain(
                'RATE_LIMIT_STORE=redis'
            )
        })
    })

    describe('P0-3: no local node_config database in any tier app', () => {
        it('omits NODE_LOCAL_DB_PATH and the /app/data volume from every app spec', async () => {
            const { apps, created, envOf } = await schedule({
                NODE_LOCAL_DB_VOLUME: 'api_local_db_data_prod',
            })

            for (const app of apps) {
                expect(envOf(app.name)).not.toContain(
                    'NODE_LOCAL_DB_PATH=/app/data/local.db'
                )
                expect(
                    envOf(app.name).some((entry) =>
                        entry.startsWith('NODE_LOCAL_DB_PATH=')
                    )
                ).toBe(false)
                const spec = created.find((s) => s.Name === app.name)
                const mounts = spec?.TaskTemplate.ContainerSpec.Mounts ?? []
                expect(
                    mounts.some(
                        (mount) =>
                            mount.Target === '/app/data' ||
                            mount.Source === 'api_local_db_data_prod'
                    )
                ).toBe(false)
            }
        })
    })

    describe('workload runtime door provisioning (explicit, off by default)', () => {
        it('keeps the runtime door off by default and passes no runtime socket/volume', async () => {
            const { envOf } = await withProcessEnv(
                {
                    NODE_AGENT_RUNTIME_ENABLED: undefined,
                    NODE_AGENT_RUNTIME_SOCKET: undefined,
                    NODE_AGENT_RUNTIME_VOLUME: undefined,
                },
                () => schedule({})
            )

            expect(envOf('svc-runtime')).toContain(
                'NODE_AGENT_RUNTIME_ENABLED=false'
            )
            expect(
                envOf('svc-runtime').some((entry) =>
                    entry.startsWith('NODE_AGENT_RUNTIME_SOCKET=')
                )
            ).toBe(false)
            expect(
                envOf('svc-runtime').some((entry) =>
                    entry.startsWith('NODE_AGENT_RUNTIME_VOLUME=')
                )
            ).toBe(false)
            expect(
                envOf('svc-bff').some((entry) =>
                    entry.startsWith('NODE_AGENT_RUNTIME_ENABLED=')
                )
            ).toBe(false)
        })

        it('passes explicit enablement, dedicated socket and volume to svc-runtime when enabled', async () => {
            const { envOf } = await withProcessEnv(
                {
                    NODE_AGENT_RUNTIME_ENABLED: 'true',
                    NODE_AGENT_RUNTIME_SOCKET: undefined,
                    NODE_AGENT_RUNTIME_VOLUME: undefined,
                },
                () => schedule({})
            )

            const runtime = envOf('svc-runtime')
            expect(runtime).toContain('NODE_AGENT_RUNTIME_ENABLED=true')
            expect(runtime).toContain(
                'NODE_AGENT_RUNTIME_SOCKET=/run/deployer-runtime/runtime.sock'
            )
            expect(runtime).toContain(
                'NODE_AGENT_RUNTIME_VOLUME=deployer-node-runtime'
            )
            // Never falls back to the node/admin socket paths.
            expect(
                runtime.find((e) => e.startsWith('NODE_AGENT_RUNTIME_SOCKET='))
            ).not.toContain('NODE_AGENT_SOCKET')
            expect(
                runtime
                    .find((e) => e.startsWith('NODE_AGENT_RUNTIME_SOCKET='))
                    ?.split('=')[1]
            ).not.toMatch(/deployer-node(\/|-admin)/)
        })

        it('accepts an explicit dedicated socket and volume, and refuses invalid config while enabled', () => {
            expect(
                tierRuntimeDoorProvisioning({
                    NODE_AGENT_RUNTIME_ENABLED: '1',
                    NODE_AGENT_RUNTIME_SOCKET:
                        '/run/deployer-runtime/custom.sock',
                    NODE_AGENT_RUNTIME_VOLUME: 'custom-runtime',
                })
            ).toEqual({
                enabled: true,
                socketPath: '/run/deployer-runtime/custom.sock',
                volumeName: 'custom-runtime',
            })
            expect(
                tierRuntimeDoorProvisioning({
                    NODE_AGENT_RUNTIME_ENABLED: 'yes',
                })
            ).toEqual({ enabled: false })
            expect(() =>
                tierRuntimeDoorProvisioning({
                    NODE_AGENT_RUNTIME_ENABLED: 'true',
                    NODE_AGENT_RUNTIME_SOCKET:
                        '/run/deployer-node-admin/admin.sock',
                })
            ).toThrow(/NODE_AGENT_RUNTIME_SOCKET/)
            expect(() =>
                tierRuntimeDoorProvisioning({
                    NODE_AGENT_RUNTIME_ENABLED: 'true',
                    NODE_AGENT_RUNTIME_VOLUME: 'deployer-node-agent-admin',
                })
            ).toThrow(/NODE_AGENT_RUNTIME_VOLUME/)
        })

        it('refuses scheduling the runtime app when explicit runtime config is invalid', async () => {
            await expect(
                withProcessEnv(
                    {
                        NODE_AGENT_RUNTIME_ENABLED: 'true',
                        NODE_AGENT_RUNTIME_SOCKET:
                            '/run/deployer-node/agent.sock',
                    },
                    () => schedule({})
                )
            ).rejects.toThrow(/NODE_AGENT_RUNTIME_SOCKET/)
        })
    })

    describe('the admin door (svc-fleet and svc-runtime only)', () => {
        const adminMount = {
            Type: 'volume',
            Source: 'deployer-node-agent-admin',
            Target: '/run/deployer-node-admin',
            ReadOnly: false,
        }

        it('gives svc-fleet and svc-runtime the admin socket env and volume, and no other app', async () => {
            const { created, envOf } = await schedule({})

            expect(envOf('svc-fleet')).toContain(
                'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock'
            )
            const fleet = created.find((s) => s.Name === 'svc-fleet')
            expect(fleet?.TaskTemplate.ContainerSpec.Mounts).toContainEqual(
                adminMount
            )

            expect(envOf('svc-runtime')).toContain(
                'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock'
            )
            const runtime = created.find((s) => s.Name === 'svc-runtime')
            expect(runtime?.TaskTemplate.ContainerSpec.Mounts).toContainEqual(
                adminMount
            )

            for (const name of [
                'svc-health',
                'svc-identity',
                'svc-project',
                'svc-bff',
            ]) {
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('NODE_AGENT_ADMIN_SOCKET=')
                    )
                ).toBe(false)
                const spec = created.find((s) => s.Name === name)
                expect(
                    spec?.TaskTemplate.ContainerSpec.Mounts ?? []
                ).not.toContainEqual(
                    expect.objectContaining({
                        Source: 'deployer-node-agent-admin',
                    })
                )
            }
        })

        it('still gives a prefixed svc-fleet the admin door, by its bare name', async () => {
            const { created, envOf } = await schedule({
                DEPLOYER_PREFIX: 'acme',
            })

            expect(envOf('svc-fleet-acme')).toContain(
                'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock'
            )
            const fleet = created.find((s) => s.Name === 'svc-fleet-acme')
            expect(fleet?.TaskTemplate.ContainerSpec.Mounts).toContainEqual(
                adminMount
            )
        })

        it('still gives a prefixed svc-runtime the admin door, by its bare name', async () => {
            const { created, envOf } = await schedule({
                DEPLOYER_PREFIX: 'acme',
            })

            expect(envOf('svc-runtime-acme')).toContain(
                'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock'
            )
            const runtime = created.find((s) => s.Name === 'svc-runtime-acme')
            expect(runtime?.TaskTemplate.ContainerSpec.Mounts).toContainEqual(
                adminMount
            )
        })
    })

    describe('per-app version identity', () => {
        /** Every app's OWN version, keyed by the swarm name it is scheduled under. */
        const OWN_VERSION: readonly (readonly [string, string])[] = [
            ['svc-health', 'health@2.0.0'],
            ['svc-identity', 'identity@2.1.0'],
            ['svc-project', 'project@2.2.0'],
            ['svc-fleet', 'fleet@2.3.0'],
            ['svc-runtime', 'runtime@2.4.0'],
            ['svc-bff', 'bff@2.5.0'],
        ]

        const VERSIONS: Record<string, string> = {
            DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0',
            DEPLOYER_SVC_IDENTITY_VERSION: 'identity@2.1.0',
            DEPLOYER_SVC_PROJECT_VERSION: 'project@2.2.0',
            DEPLOYER_SVC_FLEET_VERSION: 'fleet@2.3.0',
            DEPLOYER_SVC_RUNTIME_VERSION: 'runtime@2.4.0',
            DEPLOYER_BFF_VERSION: 'bff@2.5.0',
            DEPLOYER_RELEASE_VERSION: '2.0.0',
            // The orchestrator's OWN version: forwarding it to the tier (or to an
            // app that names none) is exactly the defect the per-app keys fix.
            DEPLOYER_VERSION: 'orchestrator@9.9.9',
        }

        const versionEntries = (env: string[]): string[] =>
            env.filter((entry) => entry.startsWith('DEPLOYER_VERSION='))

        it("gives every app its OWN DEPLOYER_VERSION, never a sibling's", async () => {
            const { envOf } = await withProcessEnv(VERSIONS, () => schedule({}))

            for (const [name, version] of OWN_VERSION) {
                expect(versionEntries(envOf(name))).toEqual([
                    `DEPLOYER_VERSION=${version}`,
                ])
            }
        })

        it('gives every app the deployment release version', async () => {
            const { apps, envOf } = await withProcessEnv(VERSIONS, () =>
                schedule({})
            )

            for (const app of apps) {
                expect(envOf(app.name)).toContain(
                    'DEPLOYER_RELEASE_VERSION=2.0.0'
                )
            }
        })

        it('treats an absent or empty version as no version at all', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0',
                    DEPLOYER_SVC_IDENTITY_VERSION: '',
                    DEPLOYER_SVC_PROJECT_VERSION: undefined,
                    DEPLOYER_SVC_FLEET_VERSION: undefined,
                    DEPLOYER_SVC_RUNTIME_VERSION: undefined,
                    DEPLOYER_BFF_VERSION: undefined,
                    DEPLOYER_RELEASE_VERSION: '',
                },
                () => schedule({})
            )

            expect(envOf('svc-health')).toContain(
                'DEPLOYER_VERSION=health@2.0.0'
            )
            for (const app of apps) {
                const env = envOf(app.name)
                if (app.name !== 'svc-health')
                    expect(versionEntries(env)).toEqual([])
                expect(
                    env.some((entry) =>
                        entry.startsWith('DEPLOYER_RELEASE_VERSION=')
                    )
                ).toBe(false)
            }
        })

        it('gives ONLY the named app its override version, leaving the rest on ambient', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0',
                    DEPLOYER_BFF_VERSION: 'bff@2.5.0',
                },
                () => schedule({}, null, null, {}, { health: 'health@3.0.0' })
            )

            expect(versionEntries(envOf('svc-health'))).toEqual([
                'DEPLOYER_VERSION=health@3.0.0',
            ])
            // The BFF keeps the version THIS process was started with.
            expect(versionEntries(envOf('svc-bff'))).toEqual([
                'DEPLOYER_VERSION=bff@2.5.0',
            ])
            expect(apps.find((app) => app.name === 'svc-health')?.version).toBe(
                'health@3.0.0'
            )
        })

        it('treats a blank override version as absent, so the ambient version wins', async () => {
            const { envOf } = await withProcessEnv(
                { DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0' },
                () => schedule({}, null, null, {}, { health: '  ' })
            )

            expect(versionEntries(envOf('svc-health'))).toEqual([
                'DEPLOYER_VERSION=health@2.0.0',
            ])
        })
    })

    describe('database-per-service (per service, never per tier)', () => {
        const DB_KEYS = [
            'SERVICE_DB_MODE=',
            'DB_SERVICE=',
            'SERVICE_DB_URL=',
            'SERVICE_DB_PASSWORD=',
            'ROLE_CATALOGUE_SOURCE=',
        ] as const

        const dbEntries = (env: string[]): string[] =>
            env.filter((entry) =>
                DB_KEYS.some((prefix) => entry.startsWith(prefix))
            )

        it('tells each service its own mode, and gives a selected one its own database and credential', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'shared',
                    SERVICE_DB_HEALTH_MODE: 'split',
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_PROJECT_MODE: 'split',
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                },
                () => schedule({})
            )

            expect(dbEntries(envOf('svc-health'))).toEqual([
                'SERVICE_DB_MODE=split',
                'DB_SERVICE=health',
                'SERVICE_DB_URL=postgresql://health:health-pw@global-db:5432/health_db',
                'SERVICE_DB_PASSWORD=health-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-project'))).toEqual([
                'SERVICE_DB_MODE=split',
                'DB_SERVICE=project',
                'SERVICE_DB_URL=postgresql://project:project-pw@global-db:5432/project_db',
                'SERVICE_DB_PASSWORD=project-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
        })

        it('keeps unselected services shared: a mode, and none of the split-only values', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'shared',
                    SERVICE_DB_HEALTH_MODE: 'split',
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_PROJECT_MODE: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                },
                () => schedule({})
            )

            for (const name of [
                'svc-identity',
                'svc-project',
                'svc-fleet',
                'svc-runtime',
            ]) {
                expect(dbEntries(envOf(name))).toEqual([
                    'SERVICE_DB_MODE=shared',
                ])
            }
        })

        it('falls back to the global SERVICE_DB_MODE and invents no password', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'split',
                    SERVICE_DB_HEALTH_MODE: 'shared',
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_IDENTITY_URL: undefined,
                    SERVICE_DB_PROJECT_MODE: undefined,
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_FLEET_URL: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                    SERVICE_DB_RUNTIME_URL: undefined,
                    SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_PROJECT_PASSWORD: undefined,
                },
                () => schedule({})
            )

            // The per-service mode wins over the global one, in BOTH directions.
            expect(dbEntries(envOf('svc-health'))).toEqual([
                'SERVICE_DB_MODE=shared',
            ])
            // identity is selected but OWNS the role tables: it keeps `database`.
            expect(dbEntries(envOf('svc-identity'))).toEqual([
                'SERVICE_DB_MODE=split',
                'DB_SERVICE=identity',
                'SERVICE_DB_URL=postgresql://identity:identity-pw@global-db:5432/identity_db',
                'SERVICE_DB_PASSWORD=identity-pw',
            ])
            // Selected with no credential: named, but no password and no URL are invented.
            expect(dbEntries(envOf('svc-project'))).toEqual([
                'SERVICE_DB_MODE=split',
                'DB_SERVICE=project',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
        })

        it("forwards the selected service's own database URL, and never a sibling's", async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'shared',
                    SERVICE_DB_HEALTH_MODE: 'split',
                    SERVICE_DB_HEALTH_URL: 'postgresql://health@db/health_db',
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_PROJECT_MODE: 'split',
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_PROJECT_URL: undefined,
                    // Set, but identity is NOT selected: a shared service gets no URL.
                    SERVICE_DB_IDENTITY_URL:
                        'postgresql://identity@db/identity_db',
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                },
                () => schedule({})
            )

            expect(dbEntries(envOf('svc-health'))).toEqual([
                'SERVICE_DB_MODE=split',
                'DB_SERVICE=health',
                'SERVICE_DB_URL=postgresql://health@db/health_db',
                'SERVICE_DB_PASSWORD=health-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            // Selected with its own password: its OWN URL, never health's.
            expect(dbEntries(envOf('svc-project'))).toEqual([
                'SERVICE_DB_MODE=split',
                'DB_SERVICE=project',
                'SERVICE_DB_URL=postgresql://project:project-pw@global-db:5432/project_db',
                'SERVICE_DB_PASSWORD=project-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(envOf('svc-project')).not.toContain(
                'SERVICE_DB_URL=postgresql://health@db/health_db'
            )
            expect(dbEntries(envOf('svc-identity'))).toEqual([
                'SERVICE_DB_MODE=shared',
            ])
        })

        it('builds the selected URL from the deployment global server, not the task default', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'shared',
                    SERVICE_DB_HEALTH_MODE: 'split',
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_PROJECT_MODE: 'split',
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_IDENTITY_URL: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                },
                () => schedule({ MANAGED_GLOBAL_DB_HOST: 'db.internal' })
            )

            const healthUrl =
                'SERVICE_DB_URL=postgresql://health:health-pw@db.internal:5432/health_db'
            expect(envOf('svc-health')).toContain(healthUrl)
            expect(envOf('svc-project')).toContain(
                'SERVICE_DB_URL=postgresql://project:project-pw@db.internal:5432/project_db'
            )
            expect(envOf('svc-project')).not.toContain(healthUrl)
            expect(dbEntries(envOf('svc-identity'))).toEqual([
                'SERVICE_DB_MODE=shared',
            ])
        })

        it("never leaks a sibling's password", async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'split',
                    SERVICE_DB_HEALTH_MODE: undefined,
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_PROJECT_MODE: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                },
                () => schedule({})
            )

            // health has no password of its own: it must not receive project's.
            expect(
                envOf('svc-health').some((entry) =>
                    entry.startsWith('SERVICE_DB_PASSWORD=')
                )
            ).toBe(false)
            expect(envOf('svc-project')).toContain(
                'SERVICE_DB_PASSWORD=project-pw'
            )
        })

        it('keeps the BFF on the shared database: no split keys at all', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'split',
                    SERVICE_DB_HEALTH_MODE: undefined,
                    SERVICE_DB_IDENTITY_MODE: undefined,
                    SERVICE_DB_PROJECT_MODE: undefined,
                    SERVICE_DB_FLEET_MODE: undefined,
                    SERVICE_DB_RUNTIME_MODE: undefined,
                    SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                },
                () => schedule({})
            )

            expect(dbEntries(envOf('svc-bff'))).toEqual([])
        })
    })

    describe('single-service image overrides', () => {
        const imageOf = (
            created: CreatedSpec[],
            name: string
        ): string | undefined =>
            created.find((spec) => spec.Name === name)?.TaskTemplate
                .ContainerSpec.Image

        it('converges only the named app from the override, and never writes process.env', async () => {
            const ambient = process.env.DEPLOYER_SVC_HEALTH_IMAGE
            const { apps, created } = await schedule({}, null, null, {
                health: 'svc-health:next',
            })

            expect(imageOf(created, 'svc-health')).toBe('svc-health:next')
            expect(imageOf(created, 'svc-identity')).toBe('svc-identity:t')
            expect(imageOf(created, 'svc-bff')).toBe('svc-bff:t')
            // The returned app reports the image that was scheduled, not the ambient tag.
            expect(apps.find((app) => app.name === 'svc-health')?.image).toBe(
                'svc-health:next'
            )
            expect(process.env.DEPLOYER_SVC_HEALTH_IMAGE).toBe(ambient)
        })

        it('overrides the BFF when it is the named app', async () => {
            const { created } = await schedule({}, null, null, {
                bff: 'svc-bff:next',
            })

            expect(created.at(-1)?.TaskTemplate.ContainerSpec.Image).toBe(
                'svc-bff:next'
            )
        })

        it('treats a blank override as no override, so an empty ambient tag still fails by name', async () => {
            await expect(
                schedule({ DEPLOYER_SVC_FLEET_IMAGE: '' }, null, null, {
                    fleet: '  ',
                })
            ).rejects.toThrow(/svc-fleet/)
        })
    })
})
