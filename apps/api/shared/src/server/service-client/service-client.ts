import { Module } from '@nestjs/common'
import { createORPCClient } from '@orpc/client'
import { createEffectClient, type EffectClient } from '@orpc/effect'
import { OpenAPILink } from '@orpc/openapi/fetch'
import { Context } from 'effect'

import { CLAIM_HEADER } from '@deployer/auth/server/claim-header'
import { apiServiceUrl, type ApiServiceName } from '@deployer/env'
import { nodeAgentLink, serviceLink } from '@deployer/mesh-client'
import { declareModule } from '@deployer/nest-effect'
import { streamLinkPlugin, withLinkPlugins } from '@deployer/orpc-utils'

import { ApprovalGuard } from '../../core/modules/approval/approval.guard'
import {
    PlatformSecret,
    type PlatformSecretShape,
} from '../../core/modules/auth/orpc/secrets'
import { SYSTEM_ACTOR_HEADER } from '../../core/modules/auth/system-actor/system-actor'

import type { ContractRouterClient, RouterContract } from '@orpc/contract'

/**
 * The link to this node's agent, when the relay is ON.
 *
 * Direct DNS between services on the platform network is the default and the BFF already makes that
 * choice explicitly (`clients/service-registry.ts`): with the relay on, the agent refuses targets on
 * the compose network — `Refused to dial replica identity-…: address-outside-swarm-cidr` — and a
 * production release dies before a deployment row exists. A node whose relay is known good turns it
 * back on with `MESH_SERVICE_RELAY=on`.
 */
const relayEnabled = process.env.MESH_SERVICE_RELAY === 'on'
const nodeAgent = relayEnabled ? nodeAgentLink() : undefined

/**
 * Reaching another SERVICE over its contract.
 *
 * ── WHY THIS EXISTS AT ALL ──────────────────────────────────────────────────
 * A service must not import another service's internals: that is what made the monolith a
 * monolith, and it is the coupling the split removes. But a service sometimes genuinely
 * needs a fact another owns — the project domain wants the DNS zones fleet holds, the
 * deployment workflow wants the source checkout fleet resolves. The sanctioned route is the
 * owner's CONTRACT, and this is the client for it.
 *
 * ── THE TRANSPORT ───────────────────────────────────────────────────────────
 * On a node that has an agent, every call goes through it: the agent picks the replica, answers redirects itself and
 * carries the answer back, and the service serves the call over its mesh websocket, which is a persistent RPC link. On a
 * node with no agent the call goes straight to the service's HTTP surface (`OpenAPILink`, because services implement their
 * contracts with `@Implement`, which serves each procedure at the OpenAPI route its contract declares), which is how a node
 * works alone before it is part of anything. The BFF's client makes the same choice for the same reason.
 */
export type ServiceClientShape = {
    /**
     * A client for `name`, typed to the contract the caller passes.
     *
     * Generic in the contract rather than fixed per service: a caller that imports `providersContract` gets inference on
     * that call, while this service never has to know about any contract — the coupling that would otherwise make it a
     * routing table. One client per (service, contract) pair.
     *
     * The methods return PROMISES. Prefer `effectClientFor` inside an Effect program: it keeps the call in
     * the effect runtime, so interruption, retry, timeouts and typed errors apply, and a failure stays in the
     * error channel instead of becoming a rejection.
     */
    readonly clientFor: <TContract extends RouterContract>(
        name: ApiServiceName,
        contract: TContract
    ) => ContractRouterClient<TContract>
    /**
     * The same client, with every procedure returning a lazy `Effect` instead of a `Promise`.
     *
     * This is the form an Effect service should use: `yield*` the call and the runtime handles interruption
     * and error propagation, so a service never has to `await` inside a generator or lose the failure type.
     * Interrupting the effect aborts the underlying RPC (see `@orpc/effect`'s `createEffectClient`).
     *
     * Same cache as `clientFor`: one client per (service, contract, mode).
     */
    readonly effectClientFor: <TContract extends RouterContract>(
        name: ApiServiceName,
        contract: TContract
    ) => EffectClient<ContractRouterClient<TContract>>
    /**
     * A client that calls `name` AS THE SYSTEM: every request carries `token`, a signed system-actor claim (see
     * `auth/system-actor`), for procedures no user session may reach. Not cached: a claim is short-lived and per event,
     * so a cached link would keep presenting an expired one. Building a link is a handful of allocations.
     */
    readonly systemActorClientFor: <TContract extends RouterContract>(
        name: ApiServiceName,
        contract: TContract,
        token: string
    ) => ContractRouterClient<TContract>
    /**
     * A client that presents a signed CLAIM on every call: `x-actor-claim` (`AUTH-057`).
     *
     * One method for both kinds, because the wire format is one format: an actor claim for a call made on a user's
     * behalf (the BFF's fan-out), a service token for a background caller with no user at all (`ARCH-056`). Mint with
     * `signActorClaim` / `signServiceToken` from `@deployer/auth/server`; the claim is `aud`-bound, so the `name` here
     * must be the audience it was minted for.
     *
     * Not cached: a claim lives 30–60 s and belongs to one call, so a cached link would replay an expired one.
     */
    readonly claimClientFor: <TContract extends RouterContract>(
        name: ApiServiceName,
        contract: TContract,
        token: string
    ) => ContractRouterClient<TContract>
    /**
     * A client for `name` that carries `headers` on every call.
     *
     * The one caller is a service fanning a user's request out to a peer that authenticates the CALLER (project -> fleet
     * for DNS): the headers are the forwarded session/api-key credentials, not a new identity. Required at the call site
     * because the alternative — a client that sends nothing — is exactly the anonymous 401 this replaces (ARCH-057).
     *
     * Not cached: the credentials belong to one request, and a cached link would keep presenting the first caller's.
     */
    readonly clientForWithHeaders: <TContract extends RouterContract>(
        name: ApiServiceName,
        contract: TContract,
        headers: () => Readonly<Record<string, string>>
    ) => ContractRouterClient<TContract>
}

/**
 * What it returns are oRPC clients (Promise-based by nature), and building one is synchronous: the shape is plain
 * functions, not Effects.
 */
export class ServiceClient extends Context.Service<
    ServiceClient,
    ServiceClientShape
>()('shared/ServiceClient') {
    static readonly live = class ServiceClientImpl implements ServiceClientShape {
        /**
         * Keyed by the CONTRACT OBJECT rather than by name: two callers reaching the same service through different
         * sub-contracts must not receive each other's client — a link built for one shape answers the other with a 404 rather
         * than something actionable. A WeakMap makes that identity exact and lets a contract be collected with its client.
         */
        private readonly clients = new WeakMap<
            object,
            Map<ApiServiceName, unknown>
        >()

        /** A link for `name` + `contract`, choosing mesh or direct HTTP the same way for both client modes. */
        private linkFor(name: ApiServiceName, contract: RouterContract) {
            return nodeAgent === undefined
                ? new OpenAPILink(contract, { origin: apiServiceUrl(name) })
                : serviceLink({ agent: nodeAgent, service: name, contract })
        }

        /**
         * The same link, with the stream plugin installed, for an Effect caller.
         *
         * The plugin is applied by WRAPPING THE LINK, not by passing it to the constructor, because
         * `OpenAPILink` has no `plugins` option (verified: the options type has no such field) and
         * `serviceLink` returns a bare `ClientLink`. Wrapping `call` is the one seam both branches share, so
         * a node with an agent and a node working alone convert identically.
         */
        private effectLinkFor(name: ApiServiceName, contract: RouterContract) {
            return withLinkPlugins(this.linkFor(name, contract), [
                streamLinkPlugin(contract),
            ])
        }

        clientFor<TContract extends RouterContract>(
            name: ApiServiceName,
            contract: TContract
        ): ContractRouterClient<TContract> {
            const perContract =
                this.clients.get(contract) ?? new Map<ApiServiceName, unknown>()
            this.clients.set(contract, perContract)

            const existing = perContract.get(name)
            if (existing !== undefined)
                return existing as ContractRouterClient<TContract>

            const client = createORPCClient<ContractRouterClient<TContract>>(
                this.linkFor(name, contract)
            )
            perContract.set(name, client)
            return client
        }

        effectClientFor<TContract extends RouterContract>(
            name: ApiServiceName,
            contract: TContract
        ): EffectClient<ContractRouterClient<TContract>> {
            const perContract =
                this.clients.get(contract) ?? new Map<ApiServiceName, unknown>()
            this.clients.set(contract, perContract)

            // Distinct key: the Effect client is a different object over the same link, and handing a
            // caller the Promise one would silently drop interruption and the typed error channel.
            const cacheKey = `effect:${name}`
            const existing = perContract.get(cacheKey as ApiServiceName)
            if (existing !== undefined)
                return existing as EffectClient<ContractRouterClient<TContract>>

            const client = createEffectClient(
                createORPCClient<ContractRouterClient<TContract>>(
                    this.effectLinkFor(name, contract)
                )
            )
            perContract.set(cacheKey as ApiServiceName, client)
            return client
        }

        systemActorClientFor<TContract extends RouterContract>(
            name: ApiServiceName,
            contract: TContract,
            token: string
        ): ContractRouterClient<TContract> {
            const headers = { [SYSTEM_ACTOR_HEADER]: token }
            return createORPCClient<ContractRouterClient<TContract>>(
                nodeAgent === undefined
                    ? new OpenAPILink(contract, {
                          origin: apiServiceUrl(name),
                          headers,
                      })
                    : serviceLink({
                          agent: nodeAgent,
                          service: name,
                          contract,
                          headers: () => headers,
                      })
            )
        }

        claimClientFor<TContract extends RouterContract>(
            name: ApiServiceName,
            contract: TContract,
            token: string
        ): ContractRouterClient<TContract> {
            const headers = { [CLAIM_HEADER]: token }
            return createORPCClient<ContractRouterClient<TContract>>(
                nodeAgent === undefined
                    ? new OpenAPILink(contract, {
                          origin: apiServiceUrl(name),
                          headers,
                      })
                    : serviceLink({
                          agent: nodeAgent,
                          service: name,
                          contract,
                          headers: () => headers,
                      })
            )
        }

        clientForWithHeaders<TContract extends RouterContract>(
            name: ApiServiceName,
            contract: TContract,
            headers: () => Readonly<Record<string, string>>
        ): ContractRouterClient<TContract> {
            return createORPCClient<ContractRouterClient<TContract>>(
                nodeAgent === undefined
                    ? new OpenAPILink(contract, {
                          origin: apiServiceUrl(name),
                          headers,
                      })
                    : serviceLink({
                          agent: nodeAgent,
                          service: name,
                          contract,
                          headers,
                      })
            )
        }
    }
}

/**
 * Provides `ServiceClient`.
 *
 * Global because the dependency is a TRANSPORT, not a domain: a module that needs to reach
 * a peer should import it once rather than thread a provider through every domain module,
 * and there is nothing per-module to configure.
 */
@Module({})
export class ServiceClientModule {
    static forRoot() {
        return declareModule(
            {
                module: ServiceClientModule,
                global: true,
                providers: [
                    {
                        provide: ServiceClient,
                        useClass: ServiceClient.live,
                    },
                    {
                        provide: ApprovalGuard,
                        useFactory: (
                            services: ServiceClientShape,
                            secrets: PlatformSecretShape
                        ) => new ApprovalGuard.live(services, secrets),
                        inject: [ServiceClient, PlatformSecret],
                    },
                ],
                exports: [ServiceClient, ApprovalGuard],
            },
            // `ServiceClient` is an ordinary Nest class: nothing Effect-shaped crosses this boundary.
            {
                provides: [ServiceClient, ApprovalGuard],
                exports: [ServiceClient, ApprovalGuard],
                global: true,
            }
        )
    }
}
