import { Stream } from 'effect'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'

/**
 * The runtime events a node relays to its peers: everything the engine reports
 * except swarm `task` events.
 *
 * Task events were never part of the relayed per-source streams (container, image,
 * network, volume, service and the system sources), so they are not sent to peers; the
 * relay keeps that behaviour.
 */
export function relayableRuntimeEvents<A extends DockerRuntimeEvent, E, R>(
    source: Stream.Stream<A, E, R>
): Stream.Stream<A, E, R> {
    // Generic in `E` and `R` on purpose: filtering cannot fail and cannot add a
    // requirement, so pinning the return to `Stream<…>` would ERASE the source's own error
    // and service channels and turn a typed engine failure back into `never`.
    return source.pipe(Stream.filter((event) => event.source !== 'task'))
}
