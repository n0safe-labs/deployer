import { Context, Effect } from 'effect'

import {
    platformContract,
    type ManagedWebState,
} from '@deployer/fleet-contracts'

import { ServiceClientRegistry } from '../../../clients/service-registry'

/**
 * The managed web app's state and actions, read from the service that owns them.
 *
 * ── WHY A CLIENT AND NOT AN IMPORT ──────────────────────────────────────────
 * The console pages are the BFF's FALLBACK visual for the console URL, rendered when
 * no web app is running. The state they show — enabled, origin, tunnel, health —
 * belongs to fleet's platform domain, across a service boundary. The earlier version
 * imported `PlatformManagedWebService` directly, so the BFF compiled against fleet's
 * internals; that is the coupling the split removes, and the reason this goes through
 * the contract.
 *
 * ── WHY NOTHING HERE IS CACHED ──────────────────────────────────────────────
 * A console page is opened to see the CURRENT state, so caching it would cache the
 * one thing the operator came to check.
 *
 * ── WHY THE MUTATIONS LIVE HERE AND NOT IN THE VIEWS ────────────────────────
 * The views are client components: they hold a React Query hook but they cannot hold
 * a service client, and they must not know which service owns the action. Keeping the
 * calls behind this service is what lets the page stay a page — and what makes the
 * BFF's `console.*` procedures the only surface the browser addresses, instead of the
 * browser reaching a service namespace directly.
 */
/**
 * The client's procedures.
 *
 * The error channel is left to INFERENCE from the platform client rather than named here: the oRPC
 * Effect client reports `Error | ORPCError<...>`, and spelling that union by hand would duplicate the
 * library's own type and drift from it.
 */
/**
 * The client's procedures.
 *
 * `{ state }` for every action is not a guess: the fleet platform contract declares exactly that shape for
 * all five (`managedWebActionOutputSchema`, `setManagedWebOriginOutputSchema`,
 * `enableManagedWebTunnelOutputSchema`), and the console contract mirrors it. Naming it once here is what
 * lets `.effect()` check the handler's return — the check `.handler()` never performed.
 */
export type ManagedWebClientShape = {
    readonly state: () => Effect.Effect<ManagedWebState, Error>
    readonly toggle: () => Effect.Effect<ManagedWebAction, Error>
    readonly restart: () => Effect.Effect<ManagedWebAction, Error>
    readonly setOrigin: (input: {
        origin: string | null
    }) => Effect.Effect<ManagedWebAction, Error>
    readonly enableTunnel: (input: {
        hostname: string
    }) => Effect.Effect<ManagedWebAction, Error>
    readonly disableTunnel: () => Effect.Effect<ManagedWebAction, Error>
}

/**
 * A fleet ACTION's answer: the created-resource envelope around the fresh state.
 *
 * The platform contract declares `b.body(...)` on a `create()`, so the wire shape is
 * `{ status: 201, body: { state } }`. `.handler()` passed the raw client result through unchecked; `.effect()`
 * compares it with the declaration, which is exactly the check that was missing.
 */
type ManagedWebAction = {
    readonly status: 201
    readonly body: { readonly state: ManagedWebState }
}

export class ManagedWebClient extends Context.Service<
    ManagedWebClient,
    ManagedWebClientShape
>()('bff/ManagedWebClient') {
    static readonly live = class implements ManagedWebClientShape {
        constructor(private readonly clients: ServiceClientRegistry) {}

        /** The platform client, bound with the caller's credentials by the registry. */
        private get platform() {
            return this.clients.effectFor('fleet', platformContract)
        }

    state() {
        return this.platform.getManagedWebState({})
    }

    toggle() {
        return this.platform.toggleManagedWeb({})
    }

    restart() {
        return this.platform.restartManagedWeb({})
    }

    setOrigin(input: { origin: string | null }) {
        return this.platform.setManagedWebOrigin(input)
    }

    enableTunnel(input: { hostname: string }) {
        return this.platform.enableManagedWebTunnel(input)
    }

    disableTunnel() {
        return this.platform.disableManagedWebTunnel({})
    }
    }
}
