import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { toDockerServiceSpec } from '@deployer/docker'
import type { DockerEngineShape } from '@deployer/docker'
import type { NodeDoorClient, NodeDoorStatus } from '@deployer/mesh-client'

import { testEnvService } from '../../test-support/env'

import { ServicesTierProvisioner } from './services-tier-provisioner.service'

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
    TaskTemplate: {
        ContainerSpec: {
            Env: string[]
            Image: string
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
})
