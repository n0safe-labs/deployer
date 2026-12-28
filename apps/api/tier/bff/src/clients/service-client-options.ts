import {
    API_SERVICE_NAMES,
    API_SERVICES,
    type ApiServiceName,
} from '@deployer/env'
import { nodeAgentLink, serviceLink } from '@deployer/mesh-client'
import { withLinkPlugins } from '@deployer/orpc-utils/observable/link-plugins'
import { observableLinkPlugin } from '@deployer/orpc-utils/observable/observable-plugin'
import { ObservableLinkPlugin } from '@deployer/orpc-utils/utils/observable/link-plugin'
import type { ServiceClientOptions } from '@deployer/service-client'
import { serviceAuthHeaders } from '@deployer/shared/core/modules/auth/service-auth/service-auth-context'

import { serviceOrigin } from './service-origin'

/**
 * The link to the agent of this node, when it has one. Lazy: the socket is only opened by the first call.
 *
 * A node with no agent (a dev run, or a node that was not given one yet) reaches its services directly, which is how a node
 * works alone before it is part of anything; with one, every call to a service goes through the agent, which picks the
 * replica, answers redirects and carries the answer back. `NODE_AGENT_SOCKET` is where the deployment mounted the socket,
 * not a node setting.
 */
/**
 * Whether service-to-service calls ride the node agent's relay.
 *
 * OFF by default, and that is a deliberate, measured choice:
 *
 *   - the relay crashed on EVERY call — `context.request.headers.get is not a
 *     function` on Node's plain-object headers (fixed, and the trace header now
 *     rides along);
 *   - with that fixed it refuses the target instead:
 *     `Refused to dial replica project-…: address-outside-swarm-cidr`.
 *
 * Both are the agent's business, and until they are settled a broken relay must not
 * take the platform's reads with it: every panel showed "couldn't read …" while all
 * seven services were healthy. Direct DNS between services on the platform overlay is
 * what a single-node deployment has always used, so it is the default here;
 * `MESH_SERVICE_RELAY=on` puts calls back through the agent on a node whose relay is
 * known-good.
 */
const relayEnabled = process.env.MESH_SERVICE_RELAY === 'on'
const nodeAgent = relayEnabled ? nodeAgentLink() : undefined

/**
 * How the BFF reaches a service.
 *
 * ── WHY THIS IS THE APPLICATION'S AND NOT THE PACKAGE'S ─────────────────────
 * The package knows HOW to call a service (bind a contract, attach headers, cache
 * one client per service). It cannot know WHICH services exist or WHERE they answer
 * — that is this deployment's business, and it lives in `API_SERVICES`, the same
 * catalog the services are STARTED from. Keeping the two together is what makes it
 * impossible for a service to be listening on one address and called on another.
 */
export const bffServiceClientOptions: ServiceClientOptions<ApiServiceName> = {
    resolveOrigin: serviceOrigin,
    // Reconcile Observable outputs with the SSE transport exactly as the
    // dashboard's own client does. Without it, a streaming procedure (image
    // scans, live logs) reaches the BFF as an AsyncIterable and the screen
    // mapping throws instead of forwarding events.
    plugins: (contract) => [new ObservableLinkPlugin(contract)],
    // Per request, not at construction: the identity belongs to the CALLER, and the client instances are cached across
    // requests. The service name is the claim AUDIENCE (`ARCH-054`), so one cached client still mints per peer.
    headers: (service) => serviceAuthHeaders(service),
    // The mesh link is a bare `{ call }`: there is no StandardLink for
    // `ObservableLinkPlugin` to install into. The same contract transform runs
    // outside the deadline link, so a streamed procedure keeps the exact caller
    // shape the direct OpenAPI transport gives it — one transport semantics,
    // whichever route the call takes.
    decorateLink: (link, contract) =>
        withLinkPlugins(link, [observableLinkPlugin(contract)]),
    // Through the agent when there is one: the caller's claim rides on each call, so the service authenticates the
    // caller exactly as it did when the BFF called it directly.
    link:
        nodeAgent === undefined
            ? undefined
            : (service, contract, headers) =>
                  serviceLink({
                      agent: nodeAgent,
                      service,
                      contract,
                      headers,
                  }),
}

/**
 * Every service the catalog declares, with where it is expected to answer.
 */
export function describeCatalog(): {
    name: ApiServiceName
    url: string
    description: string
}[] {
    return API_SERVICE_NAMES.map((name) => ({
        name,
        url: serviceOrigin(name),
        description: API_SERVICES[name].description,
    }))
}
