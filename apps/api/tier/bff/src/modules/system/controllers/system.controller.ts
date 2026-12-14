import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { publicAccess } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SystemInfoService } from '../services/system-info.service'

/**
 * `system.info` — the version handshake a client runs before it speaks procedures.
 *
 * Public: `login` calls it before a credential exists, and a version check that
 * requires a session cannot report the mismatch that blocks the login.
 */
@Controller()
export class SystemController {
    @Implement(bffContract.system.info)
    info() {
        return procedure(bffContract.system.info)
            .use(publicAccess())
            .use(
                accessPublic(
                    'the CLI and dashboard need the API contract version before login'
                )
            )
            .effect(function* () {
                const system = yield* SystemInfoService
                return yield* system.info()
            })
    }
}
