import { Effect } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { SwarmBootstrap, type SwarmBootstrapPorts } from './swarm-bootstrap'

import { Layer, Logger } from 'effect'

import { DockerEngine } from '@deployer/docker'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'

import { SwarmCluster } from '../cluster/swarm-cluster'

import {
    SwarmBootPolicyService,
    SwarmParticipationDefaultsService,
} from '../config'
import {
    SwarmParticipation,
    type SwarmParticipationShape,
} from '../participation/swarm-participation'

const snapshot = {
    localNodeState: 'active',
    nodeCount: 1,
    managerCount: 1,
    master: null,
    localNode: { swarmRole: 'manager', availability: 'active' },
}

function participation(
    overrides: {
        done?: boolean
        fail?: boolean
        localNodeState?: string
    } = {}
) {
    const converge = vi.fn(() =>
        overrides.fail
            ? Effect.fail(new Error('no cluster') as never)
            : Effect.succeed({
                  ...snapshot,
                  ...(overrides.localNodeState === undefined
                      ? {}
                      : { localNodeState: overrides.localNodeState }),
              } as never)
    )
    const effectiveConfig = vi.fn(() =>
        Effect.succeed({ policy: 'auto' } as never)
    )
    const shape = {
        converge,
        setupDone: () => Effect.succeed(overrides.done ?? true),
        effectiveConfig,
    } as unknown as SwarmParticipationShape
    return { shape, converge, effectiveConfig }
}

describe('SwarmBootstrap', () => {
    /** The members yield `SwarmParticipation`, so every run provides it — the same act the app runtime does. */
    /**
     * The bootstrap now YIELDS its collaborators, so a spec provides them as a Layer — and the fake
     * participation declares no ports of its own, so the rest of the requirement is satisfied with
     * a boot policy and an engine that are never reached.
     */
    const withParticipation = <A, E>(
        effect: Effect.Effect<A, E, SwarmBootstrapPorts>,
        shape: SwarmParticipationShape,
        convergeOnBoot = true
    ): Effect.Effect<A, E> =>
        effect.pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(SwarmParticipation, shape),
                    Layer.succeed(SwarmBootPolicyService, { convergeOnBoot }),
                    Layer.succeed(DockerEngine, {} as never),
                    // The fake participation's shape declares no ports, but the real one yields
                    // these, and `SwarmBootstrapPorts` carries the union.
                    Layer.succeed(
                        SwarmParticipationDefaultsService,
                        {} as never
                    ),
                    Layer.succeed(NodeConfigRepository, {} as never),
                    Layer.succeed(ClusterNodeRepository, {} as never),
                    Layer.succeed(SwarmCluster, {} as never)
                )
            )
        )

    it('converges at boot only when this app may and setup is done', async () => {
        const { shape, converge } = participation()
        await Effect.runPromise(
            withParticipation(new SwarmBootstrap.live().onBoot, shape)
        )
        expect(converge).toHaveBeenCalledTimes(1)

        // `convergeOnBoot: false` is now the BOOT POLICY service, not a constructor argument.
        const disabled = participation()
        await Effect.runPromise(
            withParticipation(
                new SwarmBootstrap.live().onBoot,
                disabled.shape,
                false
            )
        )
        expect(disabled.converge).not.toHaveBeenCalled()

        const notDone = participation({ done: false })
        await Effect.runPromise(
            withParticipation(new SwarmBootstrap.live().onBoot, notDone.shape)
        )
        expect(notDone.converge).not.toHaveBeenCalled()
    })

    it('claims "Swarm active" only when the engine converged to an active state', async () => {
        const inactive = participation({ localNodeState: 'inactive' })
        const messages: string[] = []
        const logger = Logger.make(({ message }) => {
            messages.push(String(message))
        })

        await Effect.runPromise(
            withParticipation(
                new SwarmBootstrap.live()
                    .converge('boot')
                    .pipe(
                        Effect.provide(
                            Logger.replace(Logger.defaultLogger, logger)
                        )
                    ),
                inactive.shape
            )
        )

        expect(inactive.converge).toHaveBeenCalledTimes(1)
        expect(inactive.effectiveConfig).not.toHaveBeenCalled()
        expect(
            messages.some((line) => line.includes('Swarm active'))
        ).toBe(false)
        expect(
            messages.some((line) => line.includes('Swarm not active'))
        ).toBe(true)
    })

    it('never fails: a failed convergence only degrades', async () => {
        const { shape } = participation({ fail: true })

        await expect(
            Effect.runPromise(
                withParticipation(
                    new SwarmBootstrap.live().converge('setup'),
                    shape
                )
            )
        ).resolves.toBeUndefined()
    })

    it('resolves the participation per call, so one instance serves any runtime', async () => {
        const first = participation()
        const second = participation()
        const bootstrap = new SwarmBootstrap.live()

        await Effect.runPromise(
            withParticipation(bootstrap.converge('boot'), first.shape)
        )
        await Effect.runPromise(
            withParticipation(bootstrap.converge('boot'), second.shape)
        )

        expect(first.converge).toHaveBeenCalledTimes(1)
        expect(second.converge).toHaveBeenCalledTimes(1)
    })
})
