import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { toDockerServiceSpec } from '@deployer/docker'
import type { DockerEngineShape } from '@deployer/docker'
import type { NodeDoorClient, NodeDoorStatus } from '@deployer/mesh-client'

import { testEnvService } from '../../../test-support/env'

import {
    planTierReplicas,
    ServicesTierProvisioner,
    tierAuthEnvironment,
    tierReplicaFlags,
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
    DEPLOYER_SVC_JOBS_IMAGE: 'svc-jobs:t',
    DEPLOYER_SVC_AGENT_IMAGE: 'svc-agent:t',
    DEPLOYER_WORKER_EXECUTION_IMAGE: 'worker-execution:t',
    DEPLOYER_WORKER_DELIVERY_IMAGE: 'worker-delivery:t',
    DEPLOYER_WORKER_MAINTENANCE_IMAGE: 'worker-maintenance:t',
    DEPLOYER_WORKER_RECONCILIATION_IMAGE: 'worker-reconciliation:t',
}

const WORKER_APPS = [
    'svc-execution-worker',
    'svc-delivery-worker',
    'svc-maintenance-worker',
    'svc-reconciliation-worker',
] as const

/** The base app whose mounts and doors a scheduled app inherits. */
function baseAppOf(name: string): string {
    const bare = name.replace(/^svc-/, '')
    if (!bare.endsWith('-worker')) return bare
    switch (bare) {
        case 'execution-worker':
            return 'runtime'
        case 'delivery-worker':
            return 'identity'
        case 'maintenance-worker':
            return 'bff'
        case 'reconciliation-worker':
            return 'fleet'
        default:
            return bare.slice(0, -'-worker'.length)
    }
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
    const ensuredVolumes: string[] = []
    // The engine's `reconcile` takes the platform's spec; the Docker spec it becomes is what the
    // assertions read, so the mapper runs for real.
    const docker = {
        networks: { ensureOverlay: () => Effect.void },
        volumes: {
            ensure: (name: string) =>
                Effect.sync(() => {
                    ensuredVolumes.push(name)
                }),
        },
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
            MANAGED_GLOBAL_DB_HOST: 'global-db',
            MANAGED_GLOBAL_DB_PORT: '5432',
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
    return { apps, created, envOf, ensuredVolumes }
}

describe('ServicesTierProvisioner', () => {
    it('schedules the services, then the workers, then the BFF last, from the configured images', async () => {
        const { apps, created } = await schedule({})

        expect(apps.map((a) => a.name)).toEqual([
            // The boot authority is NOT here: it runs under compose and owns this
            // convergence, so scheduling itself would create a second instance.
            'svc-health',
            'svc-identity',
            'svc-project',
            'svc-fleet',
            'svc-runtime',
            'svc-jobs',
            'svc-agent',
            'svc-execution-worker',
            'svc-delivery-worker',
            'svc-maintenance-worker',
            'svc-reconciliation-worker',
            'svc-bff',
        ])
        expect(created).toHaveLength(12)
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
        await expect(schedule({ DEPLOYER_SVC_JOBS_IMAGE: '' })).rejects.toThrow(
            /svc-jobs/
        )
        // Each worker is its own standalone image, so the error names the worker
        // whose image variable is empty rather than its base app.
        await expect(
            schedule({ DEPLOYER_WORKER_MAINTENANCE_IMAGE: '' })
        ).rejects.toThrow(/svc-maintenance-worker/)
        await expect(
            schedule({ DEPLOYER_WORKER_EXECUTION_IMAGE: '' })
        ).rejects.toThrow(/svc-execution-worker/)
        await expect(schedule({ DEPLOYER_BFF_IMAGE: '' })).rejects.toThrow(
            /svc-bff/
        )
    })

    it('schedules workers on their own standalone images and ports, with the worker env contract', async () => {
        const { created, envOf } = await schedule({})

        const expected = [
            ['svc-execution-worker', 'worker-execution:t', 3108, 'execution'],
            ['svc-delivery-worker', 'worker-delivery:t', 3109, 'delivery'],
            [
                'svc-maintenance-worker',
                'worker-maintenance:t',
                3110,
                'maintenance',
            ],
            [
                'svc-reconciliation-worker',
                'worker-reconciliation:t',
                3111,
                'reconciliation',
            ],
        ] as const
        for (const [name, image, port, scope] of expected) {
            const spec = created.find((s) => s.Name === name)
            expect(spec?.TaskTemplate.ContainerSpec.Image).toBe(image)
            const env = envOf(name)
            expect(env).toContain(`APP_PORT=${String(port)}`)
            expect(env).toContain('DEPLOYER_PROCESS_ROLE=worker')
            expect(env).toContain(`DEPLOYER_WORKER_SCOPE=${scope}`)
            expect(env.some((entry) => entry.startsWith('BFF_PORT='))).toBe(
                false
            )
        }
        // Every purpose worker binds its own APP_PORT; only the BFF gets BFF_PORT.
        expect(envOf('svc-bff')).toContain('BFF_PORT=3005')
        // Only the maintenance worker dials the BFF's internal URL.
        expect(envOf('svc-maintenance-worker')).toContain(
            'BFF_INTERNAL_URL=http://svc-bff:3005'
        )
        for (const name of [
            'svc-execution-worker',
            'svc-delivery-worker',
            'svc-reconciliation-worker',
            'svc-bff',
            'svc-runtime',
        ]) {
            expect(
                envOf(name).some((entry) =>
                    entry.startsWith('BFF_INTERNAL_URL=')
                )
            ).toBe(false)
        }
        for (const name of ['svc-runtime', 'svc-bff', 'svc-jobs']) {
            expect(envOf(name)).not.toContain('DEPLOYER_PROCESS_ROLE=worker')
            expect(
                envOf(name).some((entry) =>
                    entry.startsWith('DEPLOYER_WORKER_SCOPE=')
                )
            ).toBe(false)
        }
    })

    describe('every app is health-checked and rolled forward', () => {
        const NANOS_PER_MS = 1_000_000

        it("health-checks the app's OWN liveness on its own port, not the tier's readiness", async () => {
            const { apps, created } = await schedule({})

            for (const app of apps) {
                const healthCheck = created.find((s) => s.Name === app.name)
                    ?.TaskTemplate.ContainerSpec.HealthCheck
                expect(healthCheck).toEqual({
                    Test: ['CMD', '/app/bin/app', '--healthcheck'],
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

            expect(apps).toHaveLength(12)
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
                'svc-jobs': 1,
                'svc-agent': 1,
                'svc-execution-worker': 1,
                'svc-delivery-worker': 1,
                'svc-maintenance-worker': 1,
                'svc-reconciliation-worker': 1,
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
                'svc-jobs': 1,
                'svc-agent': 1,
                'svc-execution-worker': 1,
                'svc-delivery-worker': 1,
                'svc-maintenance-worker': 1,
                'svc-reconciliation-worker': 1,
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
                // jobs follows the existing non-stateless policy: it takes
                // statefulReplicas only when Redis fan-out is wired.
                'svc-jobs': 3,
                // Agent is a singleton: in-memory plan store/audit, never scales with HA/fan-out.
                'svc-agent': 1,
                // Workers are pinned to one replica regardless of HA/fan-out.
                'svc-execution-worker': 1,
                'svc-delivery-worker': 1,
                'svc-maintenance-worker': 1,
                'svc-reconciliation-worker': 1,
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
            // jobs is kept off STATELESS_TIER_APPS: conservative, like an unknown name.
            expect(
                planTierReplicas('jobs', {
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
            // Agent is a singleton in every flag combination: in-memory plan store/audit.
            expect(
                planTierReplicas('agent', {
                    ha: false,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'local',
                })
            ).toBe(1)
            expect(
                planTierReplicas('agent', {
                    ha: false,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'redis',
                })
            ).toBe(1)
            expect(
                planTierReplicas('agent', {
                    ha: true,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'local',
                })
            ).toBe(1)
            expect(
                planTierReplicas('agent', {
                    ha: true,
                    statelessReplicas: 4,
                    statefulReplicas: 4,
                    sseFanout: 'redis',
                })
            ).toBe(1)
            expect(
                planTierReplicas('agent', {
                    ha: true,
                    statelessReplicas: 1,
                    statefulReplicas: 1,
                    sseFanout: 'redis',
                })
            ).toBe(1)
            // Stateless and unknown behavior unchanged by singleton policy.
            expect(
                planTierReplicas('health', {
                    ha: true,
                    statelessReplicas: 3,
                    statefulReplicas: 4,
                    sseFanout: 'redis',
                })
            ).toBe(3)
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
            expect(runtime?.TaskTemplate.ContainerSpec.Mounts).toContainEqual(
                adminMount
            )

            for (const name of [
                'svc-health',
                'svc-identity',
                'svc-project',
                'svc-bff',
                'svc-jobs',
                'svc-agent',
                'svc-delivery-worker',
                'svc-maintenance-worker',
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

        it('gives execution-worker and reconciliation-worker the admin door inherited from their base app', async () => {
            const { created, envOf } = await schedule({})

            for (const name of [
                'svc-execution-worker',
                'svc-reconciliation-worker',
            ]) {
                expect(envOf(name)).toContain(
                    'NODE_AGENT_ADMIN_SOCKET=/run/deployer-node-admin/admin.sock'
                )
                const spec = created.find((s) => s.Name === name)
                expect(spec?.TaskTemplate.ContainerSpec.Mounts).toContainEqual(
                    adminMount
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

    describe('the engine socket', () => {
        const socketMount = {
            Type: 'bind',
            Source: '/var/run/docker.sock',
            Target: '/var/run/docker.sock',
            ReadOnly: false,
        }

        it('gives runtime, fleet, bff and their workers the socket, and no other app', async () => {
            const { created } = await schedule({})
            const mountsOf = (name: string) =>
                created.find((s) => s.Name === name)?.TaskTemplate.ContainerSpec
                    .Mounts ?? []

            for (const name of [
                'svc-runtime',
                'svc-fleet',
                'svc-bff',
                'svc-execution-worker',
                'svc-reconciliation-worker',
                'svc-maintenance-worker',
            ]) {
                expect(mountsOf(name)).toContainEqual(socketMount)
            }
            for (const name of [
                'svc-health',
                'svc-identity',
                'svc-project',
                'svc-jobs',
                'svc-agent',
                'svc-delivery-worker',
            ]) {
                expect(mountsOf(name)).not.toContainEqual(socketMount)
            }
        })
    })

    describe('prefixed worker services', () => {
        it('prefixes every worker name while keeping its own port and base env', async () => {
            const { apps, envOf } = await schedule({ DEPLOYER_PREFIX: 'acme' })
            const names = apps.map((app) => app.name)

            expect(names).toEqual(
                expect.arrayContaining([
                    'svc-execution-worker-acme',
                    'svc-delivery-worker-acme',
                    'svc-maintenance-worker-acme',
                    'svc-reconciliation-worker-acme',
                ])
            )
            expect(envOf('svc-execution-worker-acme')).toContain(
                'APP_PORT=3108'
            )
            expect(envOf('svc-execution-worker-acme')).toContain(
                'DEPLOYER_WORKER_SCOPE=execution'
            )
            const maintenance = envOf('svc-maintenance-worker-acme')
            expect(maintenance).toContain('APP_PORT=3110')
            expect(maintenance).toContain('DEPLOYER_WORKER_SCOPE=maintenance')
            expect(maintenance).toContain('NODE_CONFIG_PROJECTION_APP=bff')
            expect(
                maintenance.some((entry) => entry.startsWith('BFF_PORT='))
            ).toBe(false)
            expect(maintenance).toContain(
                'BFF_INTERNAL_URL=http://svc-bff-acme:3005'
            )
            expect(envOf('svc-bff-acme')).toContain('BFF_PORT=3005')
        })
    })

    describe('secret projection (all scheduled tier apps, workers inherit base volumes)', () => {
        const ALL_APPS = [
            'svc-health',
            'svc-identity',
            'svc-project',
            'svc-bff',
            'svc-fleet',
            'svc-runtime',
            'svc-jobs',
            'svc-agent',
            ...WORKER_APPS,
        ]
        const projectionMountOf = (name: string) => ({
            Type: 'volume',
            Source: `deployer-node-secrets-${baseAppOf(name)}`,
            Target: '/run/deployer-secrets',
            ReadOnly: true,
        })
        const localDbMount = {
            Target: '/app/data',
            ReadOnly: false,
        }

        it('ensures every base per-app projection volume exists incl jobs, never worker volumes or the shared base volume', async () => {
            const { ensuredVolumes } = await schedule({})

            expect([...ensuredVolumes].sort()).toEqual(
                [
                    'deployer-node-secrets-health',
                    'deployer-node-secrets-identity',
                    'deployer-node-secrets-project',
                    'deployer-node-secrets-bff',
                    'deployer-node-secrets-fleet',
                    'deployer-node-secrets-runtime',
                    'deployer-node-secrets-jobs',
                    'deployer-node-secrets-agent',
                ].sort()
            )
            expect(ensuredVolumes).not.toContain('deployer-node-secrets')
            for (const worker of WORKER_APPS) {
                expect(ensuredVolumes).not.toContain(
                    `deployer-node-secrets-${worker.replace(/^svc-/, '')}`
                )
            }
        })

        it('gives every scheduled app its base per-app projection mount and no shared local DB mount', async () => {
            const { created, envOf } = await schedule({})

            for (const name of ALL_APPS) {
                const bare = baseAppOf(name)
                const mounts =
                    created.find((s) => s.Name === name)?.TaskTemplate
                        .ContainerSpec.Mounts ?? []

                expect(
                    mounts.filter(
                        (mount) => mount.Target === '/run/deployer-secrets'
                    )
                ).toEqual([projectionMountOf(name)])
                expect(
                    mounts.filter((mount) =>
                        mount.Source.startsWith('deployer-node-secrets')
                    )
                ).toEqual([
                    expect.objectContaining({
                        Source: `deployer-node-secrets-${bare}`,
                    }),
                ])
                expect(mounts).not.toContainEqual(
                    expect.objectContaining({ Source: 'deployer-node-secrets' })
                )
                expect(mounts).not.toContainEqual(
                    expect.objectContaining({ Target: '/app/data' })
                )
                expect(envOf(name)).toEqual(
                    expect.arrayContaining([
                        'NODE_CONFIG_SOURCE=projection',
                        'NODE_LOCAL_DB_ENABLED=false',
                        `NODE_CONFIG_PROJECTION_APP=${bare}`,
                    ])
                )
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('NODE_LOCAL_DB_PATH=')
                    )
                ).toBe(false)
            }
        })

        it('never gives an app a sibling per-app volume or the base secrets volume', async () => {
            const { created } = await schedule({})

            for (const name of ALL_APPS) {
                const bare = baseAppOf(name)
                const mounts =
                    created.find((s) => s.Name === name)?.TaskTemplate
                        .ContainerSpec.Mounts ?? []
                const secretSources = mounts
                    .map((mount) => mount.Source)
                    .filter((source) =>
                        source.startsWith('deployer-node-secrets')
                    )

                expect(secretSources).toEqual([`deployer-node-secrets-${bare}`])
            }
        })

        it("keeps svc-bff, svc-runtime, svc-fleet and the workers' base-derived mounts off /app/data and on base projection volumes", async () => {
            const { created, envOf } = await schedule({})

            for (const name of [
                'svc-bff',
                'svc-runtime',
                'svc-fleet',
                'svc-maintenance-worker',
                'svc-execution-worker',
                'svc-reconciliation-worker',
                'svc-delivery-worker',
            ]) {
                const bare = baseAppOf(name)
                const mounts =
                    created.find((s) => s.Name === name)?.TaskTemplate
                        .ContainerSpec.Mounts ?? []

                expect(mounts).toContainEqual(projectionMountOf(name))
                expect(mounts).not.toContainEqual(
                    expect.objectContaining(localDbMount)
                )
                expect(envOf(name)).toContain('NODE_CONFIG_SOURCE=projection')
                expect(envOf(name)).toContain('NODE_LOCAL_DB_ENABLED=false')
                expect(envOf(name)).toContain(
                    `NODE_CONFIG_PROJECTION_APP=${bare}`
                )
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('NODE_LOCAL_DB_PATH=')
                    )
                ).toBe(false)
            }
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
            ['svc-jobs', 'jobs@2.6.0'],
            ['svc-agent', 'agent@1.0.0'],
            ['svc-execution-worker', 'execution-worker@2.4.0'],
            ['svc-delivery-worker', 'delivery-worker@2.1.0'],
            ['svc-maintenance-worker', 'maintenance-worker@2.5.0'],
            ['svc-reconciliation-worker', 'reconciliation-worker@2.3.0'],
            ['svc-bff', 'bff@2.5.0'],
        ]

        const VERSIONS: Record<string, string> = {
            DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0',
            DEPLOYER_SVC_IDENTITY_VERSION: 'identity@2.1.0',
            DEPLOYER_SVC_PROJECT_VERSION: 'project@2.2.0',
            DEPLOYER_SVC_FLEET_VERSION: 'fleet@2.3.0',
            DEPLOYER_SVC_RUNTIME_VERSION: 'runtime@2.4.0',
            DEPLOYER_SVC_JOBS_VERSION: 'jobs@2.6.0',
            DEPLOYER_SVC_AGENT_VERSION: 'agent@1.0.0',
            DEPLOYER_WORKER_EXECUTION_VERSION: 'execution-worker@2.4.0',
            DEPLOYER_WORKER_DELIVERY_VERSION: 'delivery-worker@2.1.0',
            DEPLOYER_WORKER_MAINTENANCE_VERSION: 'maintenance-worker@2.5.0',
            DEPLOYER_WORKER_RECONCILIATION_VERSION:
                'reconciliation-worker@2.3.0',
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
                    DEPLOYER_SVC_JOBS_VERSION: undefined,
                    DEPLOYER_SVC_AGENT_VERSION: undefined,
                    DEPLOYER_WORKER_EXECUTION_VERSION: undefined,
                    DEPLOYER_WORKER_DELIVERY_VERSION: undefined,
                    DEPLOYER_WORKER_MAINTENANCE_VERSION: undefined,
                    DEPLOYER_WORKER_RECONCILIATION_VERSION: undefined,
                    DEPLOYER_BFF_VERSION: undefined,
                    DEPLOYER_RELEASE_VERSION: '',
                },
                () => schedule({})
            )

            expect(envOf('svc-health')).toContain(
                'DEPLOYER_VERSION=health@2.0.0'
            )
            // Workers have their OWN version keys; no sibling's version leaks.
            expect(envOf('svc-delivery-worker')).not.toContain(
                'DEPLOYER_VERSION=health@2.0.0'
            )
            for (const app of apps) {
                if (app.name === 'svc-health') continue
                expect(versionEntries(envOf(app.name))).toEqual([])
            }
            for (const app of apps) {
                expect(
                    envOf(app.name).some((entry) =>
                        entry.startsWith('DEPLOYER_RELEASE_VERSION=')
                    )
                ).toBe(false)
            }
        })

        it('gives ONLY the named app its override version, never its worker; a worker override uses its own key', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0',
                    DEPLOYER_SVC_RUNTIME_VERSION: 'runtime@2.4.0',
                    DEPLOYER_BFF_VERSION: 'bff@2.5.0',
                    DEPLOYER_WORKER_EXECUTION_VERSION: 'execution-worker@2.4.0',
                    DEPLOYER_WORKER_DELIVERY_VERSION: 'delivery-worker@2.1.0',
                    DEPLOYER_WORKER_MAINTENANCE_VERSION:
                        'maintenance-worker@2.5.0',
                    DEPLOYER_WORKER_RECONCILIATION_VERSION:
                        'reconciliation-worker@2.3.0',
                },
                () =>
                    schedule(
                        {},
                        null,
                        null,
                        {},
                        {
                            health: 'health@3.0.0',
                            runtime: 'runtime@9.0.0',
                            'execution-worker': 'execution-worker@9.0.0',
                            bff: 'bff@9.0.0',
                        }
                    )
            )

            expect(versionEntries(envOf('svc-health'))).toEqual([
                'DEPLOYER_VERSION=health@3.0.0',
            ])
            // The base override does not propagate to its worker.
            expect(versionEntries(envOf('svc-delivery-worker'))).toEqual([
                'DEPLOYER_VERSION=delivery-worker@2.1.0',
            ])
            expect(versionEntries(envOf('svc-runtime'))).toEqual([
                'DEPLOYER_VERSION=runtime@9.0.0',
            ])
            expect(versionEntries(envOf('svc-execution-worker'))).toEqual([
                'DEPLOYER_VERSION=execution-worker@9.0.0',
            ])
            expect(versionEntries(envOf('svc-bff'))).toEqual([
                'DEPLOYER_VERSION=bff@9.0.0',
            ])
            // The BFF override does not propagate to the maintenance worker either.
            expect(versionEntries(envOf('svc-maintenance-worker'))).toEqual([
                'DEPLOYER_VERSION=maintenance-worker@2.5.0',
            ])
            expect(versionEntries(envOf('svc-reconciliation-worker'))).toEqual([
                'DEPLOYER_VERSION=reconciliation-worker@2.3.0',
            ])
            expect(apps.find((app) => app.name === 'svc-health')?.version).toBe(
                'health@3.0.0'
            )
            expect(
                apps.find((app) => app.name === 'svc-delivery-worker')?.version
            ).toBe('delivery-worker@2.1.0')
            expect(
                apps.find((app) => app.name === 'svc-execution-worker')?.version
            ).toBe('execution-worker@9.0.0')
        })

        it('treats a blank override version as absent, so the ambient version wins', async () => {
            const { envOf } = await withProcessEnv(
                {
                    DEPLOYER_SVC_HEALTH_VERSION: 'health@2.0.0',
                    DEPLOYER_WORKER_EXECUTION_VERSION: 'execution-worker@2.4.0',
                },
                () => schedule({}, null, null, {}, { health: '  ' })
            )

            expect(versionEntries(envOf('svc-health'))).toEqual([
                'DEPLOYER_VERSION=health@2.0.0',
            ])
            expect(versionEntries(envOf('svc-execution-worker'))).toEqual([
                'DEPLOYER_VERSION=execution-worker@2.4.0',
            ])
        })
    })

    describe('database-per-service (each service owns its database, mandatory)', () => {
        const DB_KEYS = [
            'DB_SERVICE=',
            'SERVICE_DB_URL=',
            'SERVICE_DB_PASSWORD=',
            'ROLE_CATALOGUE_SOURCE=',
        ] as const

        const dbEntries = (env: string[]): string[] =>
            env.filter((entry) =>
                DB_KEYS.some((prefix) => entry.startsWith(prefix))
            )

        const modeEntries = (env: string[]): string[] =>
            env.filter(
                (entry) =>
                    entry.startsWith('SERVICE_DB_MODE=') ||
                    /^SERVICE_DB_[A-Z]+_MODE=/.test(entry)
            )

        it('gives each DB-backed app — the five database services and their workers — its own database and credential, and none to the stateless BFF', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_IDENTITY_URL: undefined,
                    SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_FLEET_URL: undefined,
                    SERVICE_DB_FLEET_PASSWORD: 'fleet-pw',
                    SERVICE_DB_RUNTIME_URL: undefined,
                    SERVICE_DB_RUNTIME_PASSWORD: 'runtime-pw',
                },
                () => schedule({})
            )

            expect(dbEntries(envOf('svc-health'))).toEqual([
                'DB_SERVICE=health',
                'SERVICE_DB_URL=postgresql://health:health-pw@global-db:5432/health_db',
                'SERVICE_DB_PASSWORD=health-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-identity'))).toEqual([
                'DB_SERVICE=identity',
                'SERVICE_DB_URL=postgresql://identity:identity-pw@global-db:5432/identity_db',
                'SERVICE_DB_PASSWORD=identity-pw',
            ])
            expect(dbEntries(envOf('svc-project'))).toEqual([
                'DB_SERVICE=project',
                'SERVICE_DB_URL=postgresql://project:project-pw@global-db:5432/project_db',
                'SERVICE_DB_PASSWORD=project-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-fleet'))).toEqual([
                'DB_SERVICE=fleet',
                'SERVICE_DB_URL=postgresql://fleet:fleet-pw@global-db:5432/fleet_db',
                'SERVICE_DB_PASSWORD=fleet-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-runtime'))).toEqual([
                'DB_SERVICE=runtime',
                'SERVICE_DB_URL=postgresql://runtime:runtime-pw@global-db:5432/runtime_db',
                'SERVICE_DB_PASSWORD=runtime-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-bff'))).toEqual([])
            // Workers inherit their base app's database contract, if it has one.
            expect(dbEntries(envOf('svc-execution-worker'))).toEqual(
                dbEntries(envOf('svc-runtime'))
            )
            expect(dbEntries(envOf('svc-delivery-worker'))).toEqual(
                dbEntries(envOf('svc-identity'))
            )
            // maintenance-worker inherits the stateless BFF: no database contract.
            expect(dbEntries(envOf('svc-maintenance-worker'))).toEqual([])
            expect(dbEntries(envOf('svc-reconciliation-worker'))).toEqual(
                dbEntries(envOf('svc-fleet'))
            )
            // jobs and agent own no domain DB.
            expect(dbEntries(envOf('svc-jobs'))).toEqual([])
            expect(dbEntries(envOf('svc-agent'))).toEqual([])
        })

        it('never emits a mode variable from legacy SERVICE_DB_MODE inputs', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    SERVICE_DB_MODE: 'shared',
                    SERVICE_DB_HEALTH_MODE: 'shared',
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                },
                () => schedule({})
            )

            for (const app of apps) {
                expect(modeEntries(envOf(app.name))).toEqual([])
            }
            expect(dbEntries(envOf('svc-health'))).toEqual([
                'DB_SERVICE=health',
                'SERVICE_DB_URL=postgresql://health:health-pw@global-db:5432/health_db',
                'SERVICE_DB_PASSWORD=health-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-bff'))).toEqual([])
            expect(
                envOf('svc-bff').some((entry) =>
                    entry.startsWith('SERVICE_DB_URL=')
                )
            ).toBe(false)
        })

        it('names each service but invents no password when its own credential is missing', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_IDENTITY_PASSWORD: undefined,
                    SERVICE_DB_IDENTITY_URL: undefined,
                    SERVICE_DB_PROJECT_PASSWORD: undefined,
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_FLEET_PASSWORD: undefined,
                    SERVICE_DB_FLEET_URL: undefined,
                    SERVICE_DB_RUNTIME_PASSWORD: undefined,
                    SERVICE_DB_RUNTIME_URL: undefined,
                },
                () => schedule({})
            )

            // A missing password omits both URL and password; the key fails by name.
            for (const name of [
                'svc-identity',
                'svc-project',
                'svc-fleet',
                'svc-runtime',
            ]) {
                const env = envOf(name)
                expect(
                    env.some((entry) => entry.startsWith('SERVICE_DB_URL='))
                ).toBe(false)
                expect(
                    env.some((entry) =>
                        entry.startsWith('SERVICE_DB_PASSWORD=')
                    )
                ).toBe(false)
            }
            expect(dbEntries(envOf('svc-project'))).toEqual([
                'DB_SERVICE=project',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-bff'))).toEqual([])
            expect(dbEntries(envOf('svc-maintenance-worker'))).toEqual([])
            expect(dbEntries(envOf('svc-identity'))).toEqual([
                'DB_SERVICE=identity',
            ])
            expect(dbEntries(envOf('svc-health'))).toEqual([
                'DB_SERVICE=health',
                'SERVICE_DB_URL=postgresql://health:health-pw@global-db:5432/health_db',
                'SERVICE_DB_PASSWORD=health-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
        })

        it("forwards each service's own explicit URL and password, and never a sibling's", async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_HEALTH_URL: 'postgresql://health@db/health_db',
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                    SERVICE_DB_IDENTITY_URL:
                        'postgresql://identity@db/identity_db',
                    SERVICE_DB_FLEET_PASSWORD: undefined,
                    SERVICE_DB_RUNTIME_PASSWORD: undefined,
                },
                () => schedule({})
            )

            expect(dbEntries(envOf('svc-health'))).toEqual([
                'DB_SERVICE=health',
                'SERVICE_DB_URL=postgresql://health@db/health_db',
                'SERVICE_DB_PASSWORD=health-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-project'))).toEqual([
                'DB_SERVICE=project',
                'SERVICE_DB_URL=postgresql://project:project-pw@global-db:5432/project_db',
                'SERVICE_DB_PASSWORD=project-pw',
                'ROLE_CATALOGUE_SOURCE=identity',
            ])
            expect(dbEntries(envOf('svc-bff'))).toEqual([])
            expect(envOf('svc-project')).not.toContain(
                'SERVICE_DB_URL=postgresql://health@db/health_db'
            )
            expect(envOf('svc-project')).not.toContain(
                'SERVICE_DB_PASSWORD=health-pw'
            )
            const bffEnv = envOf('svc-bff')
            expect(bffEnv.some((entry) => entry.startsWith('SERVICE_DB_'))).toBe(
                false
            )
            expect(bffEnv).not.toContain(
                'SERVICE_DB_URL=postgresql://health@db/health_db'
            )
            expect(bffEnv).not.toContain('SERVICE_DB_PASSWORD=health-pw')
            expect(bffEnv).not.toContain(
                'SERVICE_DB_URL=postgresql://identity@db/identity_db'
            )
            expect(bffEnv).not.toContain('SERVICE_DB_PASSWORD=identity-pw')
            expect(bffEnv).not.toContain('SERVICE_DB_PASSWORD=project-pw')
        })

        it('builds each URL from the deployment global server, not the task default', async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_HEALTH_PASSWORD: 'health-pw',
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_RUNTIME_PASSWORD: undefined,
                    SERVICE_DB_FLEET_PASSWORD: undefined,
                    SERVICE_DB_IDENTITY_PASSWORD: undefined,
                },
                () => schedule({ MANAGED_GLOBAL_DB_HOST: 'db.internal' })
            )

            const healthUrl =
                'SERVICE_DB_URL=postgresql://health:health-pw@db.internal:5432/health_db'
            expect(envOf('svc-health')).toContain(healthUrl)
            expect(envOf('svc-project')).toContain(
                'SERVICE_DB_URL=postgresql://project:project-pw@db.internal:5432/project_db'
            )
            expect(dbEntries(envOf('svc-bff'))).toEqual([])
            expect(
                envOf('svc-bff').some((entry) =>
                    entry.startsWith('SERVICE_DB_URL=')
                )
            ).toBe(false)
            expect(envOf('svc-project')).not.toContain(healthUrl)
            expect(dbEntries(envOf('svc-identity'))).toEqual([
                'DB_SERVICE=identity',
            ])
        })

        it("never leaks a sibling's password", async () => {
            const { envOf } = await withProcessEnv(
                {
                    SERVICE_DB_HEALTH_URL: undefined,
                    SERVICE_DB_HEALTH_PASSWORD: undefined,
                    SERVICE_DB_IDENTITY_URL: undefined,
                    SERVICE_DB_IDENTITY_PASSWORD: undefined,
                    SERVICE_DB_PROJECT_URL: undefined,
                    SERVICE_DB_PROJECT_PASSWORD: 'project-pw',
                    SERVICE_DB_FLEET_URL: undefined,
                    SERVICE_DB_FLEET_PASSWORD: undefined,
                    SERVICE_DB_RUNTIME_URL: undefined,
                    SERVICE_DB_RUNTIME_PASSWORD: undefined,
                },
                () => schedule({})
            )

            for (const name of [
                'svc-health',
                'svc-identity',
                'svc-fleet',
                'svc-runtime',
                'svc-bff',
                'svc-execution-worker',
                'svc-delivery-worker',
                'svc-maintenance-worker',
                'svc-reconciliation-worker',
            ]) {
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('SERVICE_DB_PASSWORD=')
                    )
                ).toBe(false)
            }
            expect(envOf('svc-project')).toContain(
                'SERVICE_DB_PASSWORD=project-pw'
            )
            // The stateless BFF and its maintenance worker carry no DB contract or credential.
            for (const name of ['svc-bff', 'svc-maintenance-worker']) {
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('DB_SERVICE=')
                    )
                ).toBe(false)
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('SERVICE_DB_PASSWORD=')
                    )
                ).toBe(false)
                expect(envOf(name)).not.toContain(
                    'SERVICE_DB_PASSWORD=project-pw'
                )
            }
        })
    })

    describe('platform database forwarding (dedicated platform_db, mandatory)', () => {
        const PLATFORM_KEYS = [
            'PLATFORM_DB_URL=',
            'PLATFORM_DB_PASSWORD=',
        ] as const

        const platformEntries = (env: string[]): string[] =>
            env.filter((entry) =>
                PLATFORM_KEYS.some((prefix) => entry.startsWith(prefix))
            )

        it('forwards the resolved URL and password to every database-backed app and worker; stateless BFF gets none', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    PLATFORM_DB_URL: undefined,
                    PLATFORM_DB_PASSWORD: 'platform-pw',
                },
                () => schedule({ MANAGED_GLOBAL_DB_HOST: 'db.internal' })
            )

            for (const app of apps) {
                expect(platformEntries(envOf(app.name))).toEqual(
                    app.name === 'svc-bff'
                        ? []
                        : [
                              'PLATFORM_DB_URL=postgresql://platform:platform-pw@db.internal:5432/platform_db',
                              'PLATFORM_DB_PASSWORD=platform-pw',
                          ]
                )
            }
        })

        it('lets an explicit PLATFORM_DB_URL win without a password', async () => {
            const { envOf } = await withProcessEnv(
                {
                    PLATFORM_DB_URL:
                        'postgresql://platform@db.internal/platform_db',
                    PLATFORM_DB_PASSWORD: undefined,
                },
                () => schedule({})
            )

            expect(platformEntries(envOf('svc-health'))).toEqual([
                'PLATFORM_DB_URL=postgresql://platform@db.internal/platform_db',
            ])
            expect(platformEntries(envOf('svc-bff'))).toEqual([])
            expect(platformEntries(envOf('svc-execution-worker'))).toEqual([
                'PLATFORM_DB_URL=postgresql://platform@db.internal/platform_db',
            ])
        })

        it('omits URL and password when the password is missing with no explicit URL', async () => {
            const { envOf } = await withProcessEnv(
                {
                    PLATFORM_DB_URL: undefined,
                    PLATFORM_DB_PASSWORD: undefined,
                },
                () => schedule({})
            )

            expect(platformEntries(envOf('svc-health'))).toEqual([])
            expect(platformEntries(envOf('svc-bff'))).toEqual([])
            expect(platformEntries(envOf('svc-execution-worker'))).toEqual([])
        })
    })

    describe('auth mode (local on identity, remote everywhere else, mandatory)', () => {
        const AUTH_KEYS = ['AUTH_PROVIDER=', 'AUTH_SERVICE_URL='] as const

        const authEntries = (env: string[]): string[] =>
            env.filter((entry) =>
                AUTH_KEYS.some((prefix) => entry.startsWith(prefix))
            )

        it('sends every non-identity app remote auth, including the stateless BFF and workers; identity stays local', async () => {
            const { apps, envOf } = await withProcessEnv(
                {
                    SERVICE_DB_IDENTITY_PASSWORD: 'identity-pw',
                },
                () => schedule({})
            )

            expect(authEntries(envOf('svc-identity'))).toEqual([
                'AUTH_PROVIDER=local',
            ])
            // delivery-worker inherits identity's local auth, unlike the other workers.
            expect(authEntries(envOf('svc-delivery-worker'))).toEqual([
                'AUTH_PROVIDER=local',
            ])
            for (const app of apps) {
                if (app.bareName === 'identity') continue
                expect(authEntries(envOf(app.name))).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity:3102',
                ])
            }

            // The stateless BFF and its maintenance worker use remote auth and carry no DB contract.
            for (const name of ['svc-bff', 'svc-maintenance-worker']) {
                expect(authEntries(envOf(name))).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity:3102',
                ])
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('DB_SERVICE=')
                    )
                ).toBe(false)
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('SERVICE_DB_PASSWORD=')
                    )
                ).toBe(false)
                expect(envOf(name)).not.toContain(
                    'SERVICE_DB_PASSWORD=identity-pw'
                )
            }
            for (const app of apps) {
                if (app.bareName === 'identity') continue
                expect(
                    envOf(app.name).some((entry) =>
                        entry.includes('identity-pw')
                    )
                ).toBe(false)
            }
            expect(
                apps
                    .filter((app) =>
                        envOf(app.name).some((entry) =>
                            entry.includes('identity-pw')
                        )
                    )
                    .map((app) => app.name)
                    .sort()
            ).toEqual(['svc-delivery-worker', 'svc-identity'])
        })

        it('points every non-identity app at the prefixed identity service when a prefix is set', async () => {
            const { apps, envOf } = await withProcessEnv({}, () =>
                schedule({ DEPLOYER_PREFIX: 'acme' })
            )

            for (const app of apps) {
                if (app.bareName === 'identity') {
                    expect(authEntries(envOf(app.name))).toEqual([
                        'AUTH_PROVIDER=local',
                    ])
                    continue
                }
                expect(authEntries(envOf(app.name))).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity-acme:3102',
                ])
            }
            expect(envOf('svc-identity-acme')).toContain('AUTH_PROVIDER=local')
            expect(envOf('svc-bff-acme')).toContain('AUTH_PROVIDER=remote')
            expect(envOf('svc-bff-acme')).toContain(
                'AUTH_SERVICE_URL=http://svc-identity-acme:3102'
            )
        })

        it('is a pure decision: local only for identity, remote for every other app', () => {
            expect(tierAuthEnvironment('identity')).toEqual([
                'AUTH_PROVIDER=local',
            ])
            for (const name of [
                'bff',
                'health',
                'project',
                'fleet',
                'runtime',
                'jobs',
                'agent',
            ] as const) {
                expect(tierAuthEnvironment(name)).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity:3102',
                ])
                expect(tierAuthEnvironment(name, null)).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity:3102',
                ])
                expect(tierAuthEnvironment(name, '')).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity:3102',
                ])
                expect(tierAuthEnvironment(name, 'acme')).toEqual([
                    'AUTH_PROVIDER=remote',
                    'AUTH_SERVICE_URL=http://svc-identity-acme:3102',
                ])
            }
            expect(tierAuthEnvironment('identity', 'acme')).toEqual([
                'AUTH_PROVIDER=local',
            ])
        })
    })

    describe('background credential and backup policy', () => {
        it('gives the BFF and maintenance worker the background key, and no other app', async () => {
            const { envOf } = await withProcessEnv(
                { OBSERVABILITY_BACKGROUND_API_KEY: 'bg-key' },
                () => schedule({})
            )

            for (const name of ['svc-bff', 'svc-maintenance-worker']) {
                expect(envOf(name)).toContain(
                    'OBSERVABILITY_BACKGROUND_API_KEY=bg-key'
                )
            }
            for (const name of [
                'svc-runtime',
                'svc-execution-worker',
                'svc-delivery-worker',
                'svc-reconciliation-worker',
                'svc-health',
                'svc-jobs',
            ]) {
                expect(
                    envOf(name).some((entry) =>
                        entry.startsWith('OBSERVABILITY_BACKGROUND_API_KEY=')
                    )
                ).toBe(false)
            }
        })

        it('gives runtime and execution-worker the backup policy, never another app', async () => {
            const { envOf } = await withProcessEnv(
                {
                    BACKUP_S3_ENDPOINT: 'https://s3.example',
                    BACKUP_S3_BUCKET: 'backups',
                    BACKUP_ENCRYPTION_KEY: 'enc',
                    PLATFORM_DB_BACKUP_KEEP: '7',
                },
                () => schedule({})
            )

            for (const name of ['svc-runtime', 'svc-execution-worker']) {
                const env = envOf(name)
                expect(env).toEqual(
                    expect.arrayContaining([
                        'BACKUP_S3_ENDPOINT=https://s3.example',
                        'BACKUP_S3_BUCKET=backups',
                        'BACKUP_ENCRYPTION_KEY=enc',
                        'PLATFORM_DB_BACKUP_KEEP=7',
                        'PLATFORM_DB_BACKUP_NETWORK=deployer-platform-overlay',
                        'PLATFORM_DB_BACKUP_INTERVAL_SECONDS=0',
                        'PLATFORM_DB_BACKUP_DRILL_AFTER=false',
                    ])
                )
            }
            for (const name of [
                'svc-delivery-worker',
                'svc-maintenance-worker',
                'svc-reconciliation-worker',
                'svc-bff',
                'svc-agent',
            ]) {
                const env = envOf(name)
                expect(
                    env.some(
                        (entry) =>
                            entry.startsWith('BACKUP_') ||
                            entry.startsWith('PLATFORM_DB_BACKUP_')
                    )
                ).toBe(false)
            }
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

        it('keeps a base app override off its worker, and overrides a worker by its own key', async () => {
            const { apps, created } = await schedule({}, null, null, {
                runtime: 'svc-runtime:next',
                bff: 'svc-bff:next',
            })

            expect(imageOf(created, 'svc-runtime')).toBe('svc-runtime:next')
            expect(imageOf(created, 'svc-execution-worker')).toBe(
                'worker-execution:t'
            )
            expect(imageOf(created, 'svc-delivery-worker')).toBe(
                'worker-delivery:t'
            )
            expect(imageOf(created, 'svc-reconciliation-worker')).toBe(
                'worker-reconciliation:t'
            )
            expect(imageOf(created, 'svc-bff')).toBe('svc-bff:next')
            expect(imageOf(created, 'svc-maintenance-worker')).toBe(
                'worker-maintenance:t'
            )
            expect(
                apps.find((app) => app.name === 'svc-maintenance-worker')?.image
            ).toBe('worker-maintenance:t')

            const workers = await schedule({}, null, null, {
                'execution-worker': 'worker-execution:next',
                'delivery-worker': 'worker-delivery:next',
                'maintenance-worker': 'worker-maintenance:next',
                'reconciliation-worker': 'worker-reconciliation:next',
            })
            expect(imageOf(workers.created, 'svc-execution-worker')).toBe(
                'worker-execution:next'
            )
            expect(imageOf(workers.created, 'svc-delivery-worker')).toBe(
                'worker-delivery:next'
            )
            expect(imageOf(workers.created, 'svc-maintenance-worker')).toBe(
                'worker-maintenance:next'
            )
            expect(imageOf(workers.created, 'svc-reconciliation-worker')).toBe(
                'worker-reconciliation:next'
            )
            expect(imageOf(workers.created, 'svc-runtime')).toBe(
                'svc-runtime:t'
            )
            expect(imageOf(workers.created, 'svc-identity')).toBe(
                'svc-identity:t'
            )
            expect(imageOf(workers.created, 'svc-fleet')).toBe('svc-fleet:t')
            expect(imageOf(workers.created, 'svc-bff')).toBe('svc-bff:t')
            expect(
                workers.apps.find((app) => app.name === 'svc-execution-worker')
                    ?.image
            ).toBe('worker-execution:next')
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
