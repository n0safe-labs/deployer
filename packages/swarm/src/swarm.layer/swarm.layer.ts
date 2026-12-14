import { Layer } from 'effect'

import { defineEffectLayer } from '@n0safe-labs/effect-core'

import { SwarmBootstrap } from '../bootstrap/swarm-bootstrap'
import {
    SwarmLifecycle,
    SwarmLifecycleLive,
} from '../bootstrap/swarm-lifecycle'
import { SwarmCluster } from '../cluster/swarm-cluster'
import { SwarmFleet } from '../fleet/swarm-fleet'
import { SwarmJoinGrant } from '../join/swarm-join-grant'
import { SwarmParticipation } from '../participation/swarm-participation'

/**
 * Every swarm service, as one value a host registers.
 *
 * WHY `provideMerge` AND NOT `mergeAll`
 * `mergeAll` composes layers BESIDE each other and never satisfies a sibling's requirement: a layer
 * that needs `SwarmCluster` would fail with `Service not found`. `provideMerge` builds one layer and
 * makes it available to the others while also keeping it in the result, which is exactly what a package
 * of mutually-dependent services needs.
 *
 * WHY NOTHING IS REQUIRED AT BUILD TIME
 * The services yield the engine, the repositories and the config services when a METHOD runs, so the
 * layer itself builds with no ambient dependency. The host still provides those tags — it must, or the
 * call fails — but that is a runtime requirement of the operation, not of the layer's construction.
 */
const SwarmLive = Layer.mergeAll(SwarmJoinGrant.layer, SwarmLifecycleLive).pipe(
    Layer.provideMerge(
        Layer.mergeAll(SwarmFleet.layer, SwarmParticipation.layer)
    ),
    Layer.provideMerge(SwarmBootstrap.layer),
    Layer.provideMerge(SwarmCluster.layer)
)

export const SwarmLayer = defineEffectLayer({
    name: 'Swarm',
    layer: SwarmLive,
    provides: [
        SwarmCluster,
        SwarmFleet,
        SwarmParticipation,
        SwarmJoinGrant,
        SwarmBootstrap,
        SwarmLifecycle,
    ],
})
