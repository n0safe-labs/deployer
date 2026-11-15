import { Context, Effect } from 'effect'

import {
    platformContract,
    type ManagedWebState,
} from '@deployer/fleet-contracts'

import { ServiceClients } from '../../../clients/service-clients'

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
 *
 * `ServiceClients` is in the requirement channel because the platform client is now read from the
 * registry tag at call time rather than held in a constructor. `ServiceClientModule` provides it
 * globally, so no caller has to supply it.
 */
export type ManagedWebClientShape = {
    readonly state: () => Effect.Effect<ManagedWebState, Error, ServiceClients>
    readonly toggle: () => Effect.Effect<
        ManagedWebAction,
        Error,
        ServiceClients
    >
    readonly restart: () => Effect.Effect<
        ManagedWebAction,
        Error,
        ServiceClients
    >
    readonly setOrigin: (input: {
        origin: string | null
    }) => Effect.Effect<ManagedWebAction, Error, ServiceClients>
    readonly enableTunnel: (input: {
        hostname: string
    }) => Effect.Effect<ManagedWebAction, Error, ServiceClients>
    readonly disableTunnel: () => Effect.Effect<
        ManagedWebAction,
        Error,
        ServiceClients
    >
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
        /**
         * The platform client, bound with the caller's credentials by the registry.
         *
         * An Effect rather than a getter: the registry is a tag the method `yield*`s, so
         * the client can only be read inside the generator that holds the context.
         */
        private platformClient() {
            return Effect.map(ServiceClients, (clients) =>
                clients.effectFor('fleet', platformContract)
            )
        }

        state() {
            return Effect.flatMap(this.platformClient(), (platform) =>
                platform.getManagedWebState({})
            )
        }

        toggle() {
            return Effect.flatMap(this.platformClient(), (platform) =>
                platform.toggleManagedWeb({})
            )
        }

        restart() {
            return Effect.flatMap(this.platformClient(), (platform) =>
                platform.restartManagedWeb({})
            )
        }

        setOrigin(input: { origin: string | null }) {
            return Effect.flatMap(this.platformClient(), (platform) =>
                platform.setManagedWebOrigin(input)
            )
        }

        enableTunnel(input: { hostname: string }) {
            return Effect.flatMap(this.platformClient(), (platform) =>
                platform.enableManagedWebTunnel(input)
            )
        }

        disableTunnel() {
            return Effect.flatMap(this.platformClient(), (platform) =>
                platform.disableManagedWebTunnel({})
            )
        }
    }
}
