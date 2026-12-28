import { Module } from '@nestjs/common'
import { Context } from 'effect'

import { apiServiceUrl, type ApiServiceName } from '@deployer/env'
import { nodeAgentLink, serviceLink } from '@deployer/mesh-client'
import { declareModule } from '@deployer/nest-effect'
import {
    StreamLinkPlugin,
    streamLinkPlugin,
    withLinkPlugins,
} from '@deployer/orpc-utils'
import {
    ServiceClientRegistry as PackageRegistry,
    type ServiceClientOptions,
} from '@deployer/service-client'

import { SYSTEM_ACTOR_HEADER } from '../../core/modules/auth/system-actor/system-actor'

import type { ClientContext } from '@orpc/client'
import type { ContractRouterClient, RouterContract } from '@orpc/contract'
import type { EffectClient } from '@orpc/effect'

/**
 * The link to this node's agent, when the relay is ON.
 *
 * Direct DNS between services on the platform network is the default and the BFF already makes that
 * choice explicitly: with the relay on, the agent refuses targets on the compose network —
 * `Refused to dial replica identity-…: address-outside-swarm-cidr` — and a production release dies
 * before a deployment row exists. A node whose relay is known good turns it back on with
 * `MESH_SERVICE_RELAY=on`.
 */
const relayEnabled = process.env.MESH_SERVICE_RELAY === 'on'
const nodeAgent = relayEnabled ? nodeAgentLink() : undefined

/**
 * How the shared tier reaches another SERVICE over its contract.
 *
 * Direct HTTP through `apiServiceUrl` when the node has no agent; with `MESH_SERVICE_RELAY=on` and a
 * node agent, every call goes through the agent instead (`serviceLink`). Effect callers need the
 * stream plugin on both transports: a `StandardLinkPlugin` on the OpenAPI link, and the same
 * contract transform wrapped around the bare mesh link (`withLinkPlugins`) because a mesh link has
 * no `StandardLink` to install into. No base headers: the old shared clients sent none; per-request
 * credentials come from `bindEffectWithHeaders` or the BFF's own options.
 */
const tierDefaultOptions: ServiceClientOptions<ApiServiceName> = {
    resolveOrigin: apiServiceUrl,
    plugins: (contract) => [new StreamLinkPlugin<ClientContext>(contract)],
    decorateLink: (link, contract) =>
        withLinkPlugins(link, [streamLinkPlugin(contract)]),
    ...(nodeAgent === undefined
        ? {}
        : {
              link: (service, contract, headers) =>
                  serviceLink({
                      agent: nodeAgent,
                      service,
                      contract,
                      headers,
                  }),
          }),
}

/**
 * The one service-client registry for the shared tier, with the tier's transport defaults.
 *
 * `overrides` win over the tier defaults: the BFF constructs it with its full
 * `bffServiceClientOptions`, so its origin, headers, plugins and link (including an explicit
 * `link: undefined` when its node has no agent) replace the tier's.
 */
export class ServiceClientRegistry extends PackageRegistry<ApiServiceName> {
    constructor(
        overrides: Partial<ServiceClientOptions<ApiServiceName>> = {}
    ) {
        super({ ...tierDefaultOptions, ...overrides })
    }

    /**
     * An Effect client that calls `name` AS THE SYSTEM: every call carries `token`, a signed
     * system-actor claim (see `auth/system-actor`), merged over the registry's base headers.
     *
     * Fresh per call rather than cached: a claim lives about a minute and belongs to one call, so a
     * cached client would replay an expired one.
     */
    systemActorEffectFor<TContract extends RouterContract>(
        name: ApiServiceName,
        contract: TContract,
        token: string
    ): EffectClient<ContractRouterClient<TContract>> {
        return this.bindEffectWithHeaders(name, contract, () => ({
            [SYSTEM_ACTOR_HEADER]: token,
        }))
    }
}

/**
 * The shared registry as an Effect service: Effect handlers `yield* ServiceClients` instead of
 * taking the Nest class in a constructor. The module provides this tag with a factory over the one
 * registry instance.
 */
export class ServiceClients extends Context.Service<
    ServiceClients,
    ServiceClientRegistry
>()('shared/ServiceClients') {}

/**
 * Provides the shared `ServiceClientRegistry` and its `ServiceClients` tag.
 *
 * Global because the dependency is a TRANSPORT, not a domain: an app imports it once in its root
 * module instead of threading a provider through every domain module, and there is nothing
 * per-module to configure. `forRoot(options)` takes partial overrides merged over the tier defaults.
 * Retired tags (the old `ServiceClient` and `ApprovalGuard`) are not provided here; `ApprovalGuard`
 * is provided by the domain modules that use it.
 */
@Module({})
export class ServiceClientModule {
    static forRoot(
        options: Partial<ServiceClientOptions<ApiServiceName>> = {}
    ) {
        return declareModule(
            {
                module: ServiceClientModule,
                global: true,
                providers: [
                    {
                        provide: ServiceClientRegistry,
                        useFactory: () => new ServiceClientRegistry(options),
                    },
                    {
                        provide: ServiceClients,
                        useFactory: (registry: ServiceClientRegistry) => registry,
                        inject: [ServiceClientRegistry],
                    },
                ],
                exports: [ServiceClientRegistry, ServiceClients],
            },
            {
                provides: [ServiceClients],
                exports: [ServiceClients],
                global: true,
            }
        )
    }
}
