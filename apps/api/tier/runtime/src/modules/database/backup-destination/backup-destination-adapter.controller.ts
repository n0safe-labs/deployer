import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessDeferred, procedure } from '@deployer/nest-effect'
import { backupDestinationAdapterContract } from '@deployer/runtime-contracts/modules/backup-destinations'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { BackupDestinationAdapter } from './backup-destination-adapter.service'

const ADAPTER_ROLES = ['superAdmin', 'admin', 'operator'] as const

const ADAPTER_ACCESS_REASON =
    'backup destination adapter probes and uploads are executed by the runtime for authenticated platform operators/admins; the BFF already scopes the destination to the authenticated organization and never sends a credential in an answer'

/**
 * Internal runtime adapter surface for managed backup destinations (I03 F4).
 *
 * Only the BFF calls these procedures; the adapter itself never writes the
 * destination row. Every procedure declares one access middleware
 * (`accessDeferred`), matching the other runtime admin controllers.
 */
@Controller()
export class BackupDestinationAdapterController {
    @Implement(backupDestinationAdapterContract.test)
    test() {
        return procedure(backupDestinationAdapterContract.test)
            .use(requireAuth())
            .use(requirePlatformRole([...ADAPTER_ROLES]))
            .use(accessDeferred(ADAPTER_ACCESS_REASON))
            .effect(function* ({ input }) {
                const adapter = yield* BackupDestinationAdapter
                return yield* adapter.test(input)
            })
    }

    @Implement(backupDestinationAdapterContract.upload)
    upload() {
        return procedure(backupDestinationAdapterContract.upload)
            .use(requireAuth())
            .use(requirePlatformRole([...ADAPTER_ROLES]))
            .use(accessDeferred(ADAPTER_ACCESS_REASON))
            .effect(function* ({ input }) {
                const adapter = yield* BackupDestinationAdapter
                return yield* adapter.upload(input)
            })
    }
}
