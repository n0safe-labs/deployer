import { DiscoveryModule, DiscoveryService } from '@nestjs/core'

import { MeshRouterResolver } from '@deployer/mesh-router'
import { createGlobalModule, effectHostProvider } from '@deployer/nest-effect'
import { nodeAgentContract } from '@deployer/node-agent-contracts'
import { SERVICE_DRAIN } from '@deployer/shared/server'

import { meshEntries } from './mesh-discovery'
import {
    MESH_TRANSPORT_OPTIONS,
    type MeshTransportOptions,
} from './mesh-transport.options'
import { MeshTransportService } from './mesh-transport.service'
import { SERVICE_DOOR_PROCEDURES } from './service-door'

/**
 * What the doors are built against, and what the service door may serve: the same object the transport injects under
 * `MESH_TRANSPORT_OPTIONS` (for its loop intervals) and the resolver validates against.
 */
const options: MeshTransportOptions = {
    contract: nodeAgentContract,
    serviceProcedures: SERVICE_DOOR_PROCEDURES,
}

/**
 * The agent's transport, as a module: the resolver is told which contract the doors must cover and what the service door
 * may serve, and the service owns the websocket, the two unix sockets and the loops. The intervals come from
 * `ConfigService`, so a test sets a fast environment instead of passing options.
 *
 * The resolver used to arrive via the former nest mesh package's `MeshTransportModule.forRoot(...)`, which wired Nest's
 * `DiscoveryService` into it internally; here the app owns that binding — `meshEntries(discovery)` is the deferred
 * thunk the framework-free resolver reads at bootstrap, and providing the `MeshRouterResolver` tag in this module's
 * own providers (and exporting it) is the `declareModule` claim the old `forRoot` carried, via the module context.
 *
 * Global for one provider: `SERVICE_DRAIN` is the transport instance itself, and `/health/ready` lives in another
 * module that injects it optionally. Declaring it here and importing this module there would couple the probe to the
 * transport; a global export is the one edge that does not.
 */
export class NodeAgentTransportModule extends createGlobalModule({
    imports: [DiscoveryModule],
    providers: [
        effectHostProvider(),
        { provide: MESH_TRANSPORT_OPTIONS, useValue: options },
        {
            // The tag is the service; `live` is its implementation, built once from Nest's discovery.
            provide: MeshRouterResolver,
            useFactory: (discovery: DiscoveryService) =>
                new MeshRouterResolver.live({
                    entries: meshEntries(discovery),
                    options,
                }),
            inject: [DiscoveryService],
        },
        MeshTransportService,
        // The same instance the hooks stop: one object, so what the probe reads is what is draining.
        { provide: SERVICE_DRAIN, useExisting: MeshTransportService },
    ],
    exports: [MeshTransportService, SERVICE_DRAIN, MeshRouterResolver],
}) {}
