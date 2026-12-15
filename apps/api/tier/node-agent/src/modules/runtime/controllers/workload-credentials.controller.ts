import { Controller } from '@nestjs/common'
import { Effect } from 'effect'

import { procedure } from '@deployer/nest-effect'
import { declareProcedures, MeshController } from '@deployer/mesh-router'

import { requireNodeDoor } from '../../../core/orpc/node-door.guard'
import { serveMeshPeer } from '../../../core/orpc/serve'
import { WorkloadCredentialSync } from '../services/workload-credential-sync.service'
import { workloadCredentialSyncContract } from '@deployer/node-agent-contracts/node/workload-credentials'

/**
 * Admin-door workload credential projection sync. `door: 'node'` serves it
 * locally; because it is absent from SERVICE_DOOR_PROCEDURES only the admin
 * socket carries it, and `requireNodeDoor` refuses peer/network callers.
 */
@Controller()
export class WorkloadCredentialsController extends MeshController {
    static readonly procedures = declareProcedures({
        credentials: {
            door: 'node',
            group: 'workload',
            key: 'credentials',
            contract: workloadCredentialSyncContract,
        },
    })

    credentials() {
        return procedure(workloadCredentialSyncContract).effect(function* ({
            input,
            context,
        }) {
            return yield* serveMeshPeer(context)(
                Effect.gen(function* () {
                    yield* requireNodeDoor(context)
                    const sync = yield* WorkloadCredentialSync
                    return yield* sync.sync(input)
                })
            )
        })
    }
}
