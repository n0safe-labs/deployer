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
    status: NodeDoorStatus | null = null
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
    const apps = await tier.ensureTier(managedWeb)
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
            expect(
                runtime?.TaskTemplate.ContainerSpec.Mounts
            ).toContainEqual(adminMount)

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
            expect(
                runtime?.TaskTemplate.ContainerSpec.Mounts
            ).toContainEqual(adminMount)
        })
    })
})
