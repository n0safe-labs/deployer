import { Effect, PubSub, Stream } from 'effect'

import type { DockerRuntimeEvent } from '@deployer/contracts-entities'
import type { DockerError } from '@deployer/docker'

import { relayableRuntimeEvents } from '../events/relayable-runtime-events/relayable-runtime-events'

import type { DockerRuntimeEventsSourceService } from '../events/docker-runtime-events-source/docker-runtime-events-source.service'

/** What the relay needs of the mesh: the other nodes' event streams, and the id of this node once the agent has told it. */
export type RuntimeEventsPeers = {
    readonly streamRuntimeEvents: () => Stream.Stream<
        DockerRuntimeEvent,
        DockerError
    >
    readonly selfNodeId: () => string | undefined
}

/**
 * Every docker runtime event of the mesh, as one stream.
 *
 * A node's own events are what its engine reports plus what the node adds by hand (`relayRuntimeEvent`, which a scan
 * uses to announce itself). Other nodes' events are not pushed here: this relay follows each node's own stream over the
 * mesh, so a node that is slow or gone costs only its own stream, and nothing is buffered for it. Each event carries the
 * id of the node it happened on.
 */
export class DockerRuntimeMeshRelayService {
    /**
     * Events this node announces itself (`relayRuntimeEvent`).
     *
     * ── WHY A `PubSub` AND NOT A `Subject` ──────────────────────────────────
     * `relayRuntimeEvent` is a plain `void` call made from a scan, so it must stay
     * synchronous — which is what `publishUnsafe` gives. The `PubSub` is what the merged
     * stream can then be BUILT from, instead of a Subject being converted back into a
     * stream by the consumer that needs one.
     */
    private readonly pushed = Effect.runSync(
        PubSub.unbounded<DockerRuntimeEvent>()
    )

    /**
     * This node's events: the engine's, merged with the hand-announced ones.
     *
     * ── WHY THE SHARING MOVED OUT OF THIS FIELD ─────────────────────────────
     * `share({ resetOnRefCountZero: true })` was the RxJS way to follow the engine once for
     * however many subscribers there are. A Stream is a DESCRIPTION, so building it here is
     * free and per-subscriber by nature; the sharing that must happen is the caller's, and
     * `localEvents()` is where the fan-out is defined now.
     */
    private mergeLocalSources() {
        // The engine's stream is the one that can FAIL, so it goes first: `Stream.merge`
        // takes the left side's error type, and the announced side (a PubSub) cannot fail.
        // Putting them in the other order makes the merge report `never`, which would be a
        // claim that an engine failure cannot happen.
        return Stream.merge(
            relayableRuntimeEvents(this.source.stream({})),
            Stream.fromPubSub(this.pushed)
        )
    }

    constructor(
        private readonly source: Pick<
            DockerRuntimeEventsSourceService,
            'stream'
        >,
        private readonly peers: RuntimeEventsPeers
    ) {}

    /** This node's events only: what other nodes follow when they ask this one. */
    localEvents() {
        return this.mergeLocalSources().pipe(
            Stream.map((event) => this.withNodeId(event))
        )
    }

    /** Every node's events, this one's included. */
    observeRuntimeEvents() {
        return Stream.merge(
            this.localEvents(),
            this.peers.streamRuntimeEvents()
        )
    }

    /** Adds an event this node wants the whole mesh to see. */
    relayRuntimeEvent(event: DockerRuntimeEvent): void {
        PubSub.publishUnsafe(event)(this.pushed)
    }

    private withNodeId(event: DockerRuntimeEvent): DockerRuntimeEvent {
        const nodeId = this.peers.selfNodeId()
        return nodeId === undefined
            ? event
            : {
                  ...event,
                  actorAttributes: {
                      ...event.actorAttributes,
                      meshNodeId: nodeId,
                  },
              }
    }
}
