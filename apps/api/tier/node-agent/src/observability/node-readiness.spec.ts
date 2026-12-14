import { Effect } from 'effect'
import { describe, expect, it } from 'vitest'

import { AgentStore, AgentStoreError } from '../local/agent-store/agent-store'
import {
    DockerEngine,
    DockerEngineError,
} from '../network/doors/docker-engine/docker-engine'
import { HostCommands } from '../network/host-commands.port'
import { WireguardPaths } from '../network/wireguard-paths.port'
import {
    WireguardDriver,
    type WireguardDriverShape,
} from '../network/wireguard/wireguard.service'

import { NodeReadiness } from './node-readiness.service'

const DOORS = JSON.stringify({
    image: 'nginx:alpine',
    network: 'deployer',
    namePrefix: 'door',
    entryPort: 80,
    upstream: 'traefik',
    lanes: {
        local: { upstreamPort: 80 },
        private: null,
        lan: null,
    },
    rescue: [],
})

/** A store that answers `ping` and `setting`, and nothing else: readiness touches no other row. */
const store = (options: {
    readonly ping?: Effect.Effect<void, AgentStoreError>
    readonly doors?: string
}): AgentStore['Service'] =>
    ({
        ping: () => options.ping ?? Effect.void,
        setting: () => Effect.succeed(options.doors),
    }) as unknown as AgentStore['Service']

const docker = (reachable: boolean): DockerEngine['Service'] =>
    ({
        imageExists: () =>
            reachable
                ? Effect.succeed(false)
                : Effect.fail(
                      new DockerEngineError({ status: 0, message: 'no socket' })
                  ),
    }) as unknown as DockerEngine['Service']

const wireguard = (
    dump: WireguardDriverShape['dump']
): WireguardDriver['Service'] =>
    ({ dump }) as unknown as WireguardDriver['Service']

const check = (
    readiness: NodeReadiness['Service'],
    services: {
        store: AgentStore['Service']
        docker?: DockerEngine['Service']
        wireguard?: WireguardDriver['Service']
    }
) =>
    Effect.runPromise(
        readiness
            .check()
            .pipe(
                Effect.provideService(AgentStore, services.store),
                Effect.provideService(
                    DockerEngine,
                    services.docker ?? docker(true)
                ),
                Effect.provideService(
                    WireguardDriver,
                    services.wireguard ?? wireguard(() => Effect.succeed(null))
                ),
                Effect.provideService(HostCommands, new HostCommands.live()),
                Effect.provideService(WireguardPaths, new WireguardPaths.live())
            )
    )

describe('NodeReadiness', () => {
    it('is ready on a node with an answering store, no doors and no overlay', async () => {
        const report = await check(new NodeReadiness.live(), {
            store: store({}),
        })

        expect(report).toEqual({
            ready: true,
            checks: [{ check: 'store', ready: true }],
        })
    })

    it('is not ready when the store cannot be read', async () => {
        const report = await check(new NodeReadiness.live(), {
            store: store({
                ping: Effect.fail(new AgentStoreError({ operation: 'ping' })),
            }),
        })

        expect(report.ready).toBe(false)
        expect(report.checks).toEqual([{ check: 'store', ready: false }])
    })

    it('probes Docker only once a doors plan exists, and fails when the engine is unreachable', async () => {
        const report = await check(new NodeReadiness.live(), {
            store: store({ doors: DOORS }),
            docker: docker(false),
        })

        expect(report.ready).toBe(false)
        expect(report.checks).toEqual([
            { check: 'store', ready: true },
            { check: 'docker', ready: false },
        ])
    })

    it('is ready when Docker is used and answers', async () => {
        const report = await check(new NodeReadiness.live(), {
            store: store({ doors: DOORS }),
            docker: docker(true),
        })

        expect(report.ready).toBe(true)
        expect(report.checks).toContainEqual({ check: 'docker', ready: true })
    })

    it('ignores an unreachable Docker on a node that never converges doors', async () => {
        const report = await check(new NodeReadiness.live(), {
            store: store({}),
            docker: docker(false),
        })

        expect(report.ready).toBe(true)
        expect(report.checks.map((entry) => entry.check)).toEqual(['store'])
    })

    it('is not ready when the overlay is enabled and the interface is absent', async () => {
        const report = await check(
            new NodeReadiness.live({ wireguardEnabled: true }),
            {
                store: store({}),
                wireguard: wireguard(() => Effect.succeed(null)),
            }
        )

        expect(report.ready).toBe(false)
        expect(report.checks).toContainEqual({
            check: 'wireguard',
            ready: false,
        })
    })

    it('is ready when the overlay is enabled and the interface answers', async () => {
        const report = await check(
            new NodeReadiness.live({ wireguardEnabled: true }),
            {
                store: store({}),
                wireguard: wireguard(() =>
                    Effect.succeed({
                        publicKey: 'k',
                        listenPort: 51820,
                        peers: {},
                    })
                ),
            }
        )

        expect(report.ready).toBe(true)
        expect(report.checks).toContainEqual({
            check: 'wireguard',
            ready: true,
        })
    })

    it('never probes the overlay on a deployment that does not enable it', async () => {
        const report = await check(new NodeReadiness.live(), {
            store: store({}),
            wireguard: wireguard(() =>
                Effect.die('wireguard must not be read')
            ),
        })

        expect(report.ready).toBe(true)
        expect(report.checks.map((entry) => entry.check)).toEqual(['store'])
    })
})
