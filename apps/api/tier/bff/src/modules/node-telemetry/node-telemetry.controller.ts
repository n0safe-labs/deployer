import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffNodeTelemetryContract } from '@deployer/bff-contracts/modules/node-telemetry/node-telemetry'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { NodeTelemetryService } from './node-telemetry.service'

const READ_DELEGATION =
    'the fleet service enforces Node read access and tenant scope for the caller credentials forwarded by the BFF'

const INGEST_DELEGATION =
    'the node agent authenticates with a signed system-actor claim; the BFF re-signs a fleet-audience claim from the verified actor and fleet verifies node identity, tenant binding, bounds and redaction'

/**
 * Node hardware/telemetry screen surface and service-to-service ingest door.
 * Every procedure declares exactly one access middleware (`accessDelegated`);
 * reads additionally require an authenticated session.
 */
@Controller()
export class NodeTelemetryController {
    @Implement(bffNodeTelemetryContract.ingest)
    ingest() {
        return procedure(bffNodeTelemetryContract.ingest)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(INGEST_DELEGATION))
            .effect(function* ({ context, input }) {
                const service = yield* NodeTelemetryService
                return yield* service.ingest(context.systemActor, input)
            })
    }

    @Implement(bffNodeTelemetryContract.inventory)
    inventory() {
        return procedure(bffNodeTelemetryContract.inventory)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATION))
            .effect(function* ({ input }) {
                const service = yield* NodeTelemetryService
                return yield* service.inventory(input.params.nodeId)
            })
    }

    @Implement(bffNodeTelemetryContract.snapshots)
    snapshots() {
        return procedure(bffNodeTelemetryContract.snapshots)
            .use(requireAuth())
            .use(accessDelegated(READ_DELEGATION))
            .effect(function* ({ input }) {
                const service = yield* NodeTelemetryService
                return yield* service.snapshots(
                    input.params.nodeId,
                    input.query.limit
                )
            })
    }
}
