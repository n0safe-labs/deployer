import { createGlobalModule, effectHostProvider } from '@deployer/nest-effect'
import { MeshTransportModule } from '@deployer/nest-mesh'
import { nodeAgentContract } from '@deployer/node-agent-contracts'
import { SERVICE_DRAIN } from '@deployer/shared/server'

import { MeshTransportService } from './mesh-transport.service'
import { SERVICE_DOOR_PROCEDURES } from './service-door'

/**
 * The agent's transport, as a module: the resolver is told which contract the doors must cover and what the service door
 * may serve, and the service owns the websocket, the two unix sockets and the loops. The intervals come from
 * `ConfigService`, so a test sets a fast environment instead of passing options.
 *
 * Global for one provider: `SERVICE_DRAIN` is the transport instance itself, and `/health/ready` lives in another
 * module that injects it optionally. Declaring it here and importing this module there would couple the probe to the
 * transport; a global export is the one edge that does not.
 */
export class NodeAgentTransportModule extends createGlobalModule({
    imports: [
        MeshTransportModule.forRoot({
            contract: nodeAgentContract,
            serviceProcedures: SERVICE_DOOR_PROCEDURES,
        }),
    ],
    providers: [
        effectHostProvider(),
        MeshTransportService,
        // The same instance the hooks stop: one object, so what the probe reads is what is draining.
        { provide: SERVICE_DRAIN, useExisting: MeshTransportService },
    ],
    exports: [MeshTransportService, SERVICE_DRAIN],
}) {}
