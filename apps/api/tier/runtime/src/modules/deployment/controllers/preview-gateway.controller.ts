import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { procedure } from '@deployer/nest-effect'
import {
    previewGatewayStateContract,
    previewGatewayWakeContract,
} from '@deployer/runtime-contracts'
import { publicAccess } from '@deployer/shared/core/modules/auth/orpc/middlewares'

import { PreviewGatewayService } from '../services/preview-gateway.service'

/**
 * The PUBLIC preview gateway. No session: a browser on a preview host needs to
 * see "starting" and ask for the wake. The state response only names a
 * deployment and a token; the token is what authorizes the wake.
 */
@Controller()
export class PreviewGatewayController {
    @Implement(previewGatewayStateContract)
    state() {
        return procedure(previewGatewayStateContract)
            .use(publicAccess())
            .effect(function* ({ input }) {
                const gateway = yield* PreviewGatewayService
                return yield* gateway.state(input.query.host)
            })
    }

    @Implement(previewGatewayWakeContract)
    wake() {
        return procedure(previewGatewayWakeContract)
            .use(publicAccess())
            .effect(function* ({ input }) {
                const gateway = yield* PreviewGatewayService
                return yield* gateway.wake(input.deploymentId, input.token)
            })
    }
}
