import { Layer } from 'effect'

import { DockerEngine } from '@deployer/docker'
import { defineEffectLayer } from '@n0safe-labs/effect-core'
import {
    ClusterNodeRepository,
    NodeConfigRepository,
} from '@deployer/node-state'

import { SwarmBootstrap } from './bootstrap/swarm-bootstrap'
import { SwarmCluster } from './cluster/swarm-cluster'
import {
    SwarmBootPolicyService,
    SwarmElectionConfigService,
    SwarmHostHooksService,
    SwarmParticipationDefaultsService,
} from './config'
import {
    SwarmElectionLive,
    SwarmLeadership,
    SwarmLifecycle,
} from './election/swarm-leadership'
import { SwarmFleet } from './fleet/swarm-fleet'
import { SwarmJoinGrant } from './join/swarm-join-grant'
import { SwarmParticipation } from './participation/swarm-participation'

/**
 * Every swarm service, as one value a host registers.
 *
 * WHY `provideMerge` AND NOT `mergeAll`
 * `mergeAll` composes layers BESIDE each other and never satisfies a sibling's requirement: a layer
 * that needs `SwarmCluster` would fail with `Service not found`. `provideMerge` builds one layer and
 * makes it available to the others while also keeping it in the result, which is exactly what a package
 * of mutually-dependent services needs.
 *
 * WHY THE CONFIG AND THE ENGINE ARE `requires` AND NOT `provides`
 * They are the HOST's decisions — which env var names the quorum cap, which engine to drive, whether
 * this app converges at boot. The package cannot invent them, so `requires` names them and the host's
 * container supplies them, in dependency order.
 *
 * The `provides` and `requires` lists are checked against the layer's own `Layer.Success` and
 * `Layer.Services` in both directions, so they cannot drift from `SwarmLive`.
 */
const SwarmLive = Layer.mergeAll(SwarmJoinGrant.layer, SwarmElectionLive).pipe(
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
        SwarmLeadership,
        SwarmLifecycle,
    ],
    requires: [
        DockerEngine,
        NodeConfigRepository,
        ClusterNodeRepository,
        SwarmElectionConfigService,
        SwarmParticipationDefaultsService,
        SwarmHostHooksService,
        SwarmBootPolicyService,
    ],
})
