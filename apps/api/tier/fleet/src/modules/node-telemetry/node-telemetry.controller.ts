import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { nodeTelemetryContract } from '@deployer/fleet-contracts/modules/node-telemetry/contracts'
import {
    accessDelegated,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import {
    requireAuth,
    requireSystemActor,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { Node } from '@/core/access/fleet.resources'

import { NodeTelemetryService } from './node-telemetry.ports'

const INGEST_DELEGATION =
    'the node agent authenticates with a signed system-actor claim addressed to fleet and naming its node identity; the service verifies the claim binding, tenant scope, payload bounds and redaction before persisting'

/**
 * Node hardware/telemetry endpoints.
 *
 * `ingest` is service-to-service only (`requireSystemActor('fleet')`); reads
 * require a session and the existing Node read capability. Every procedure
 * declares exactly one access middleware.
 */
@Controller()
export class NodeTelemetryController {
    @Implement(nodeTelemetryContract.ingest)
    ingest() {
        return procedure(nodeTelemetryContract.ingest)
            .use(requireSystemActor('fleet'))
            .use(accessDelegated(INGEST_DELEGATION))
            .effect(function* ({ context, input }) {
                const service = yield* NodeTelemetryService
                return yield* service.ingest(context.systemActor, input)
            })
    }

    @Implement(nodeTelemetryContract.inventory)
    inventory() {
        return procedure(nodeTelemetryContract.inventory)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* ({ input }) {
                const service = yield* NodeTelemetryService
                return yield* service.read(
                    currentOrganizationId(),
                    input.params.nodeId
                )
            })
    }

    @Implement(nodeTelemetryContract.snapshots)
    snapshots() {
        return procedure(nodeTelemetryContract.snapshots)
            .use(requireAuth())
            .use(accessRequired(Node.can('read')))
            .effect(function* ({ input }) {
                const service = yield* NodeTelemetryService
                return yield* service.snapshots(
                    currentOrganizationId(),
                    input.params.nodeId,
                    input.query.limit
                )
            })
    }
}
