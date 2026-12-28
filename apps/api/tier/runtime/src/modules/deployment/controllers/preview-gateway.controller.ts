import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { accessPublic, procedure } from '@deployer/nest-effect'
import {
    previewGatewayStateContract,
    previewGatewayWakeContract,
} from '@deployer/runtime-contracts'

import { PreviewGatewayService } from '../services/preview-gateway/preview-gateway.service'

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
            .use(
                accessPublic(
                    'a browser on a preview host has no session; the state names the deployment and a token, and the token authorizes the wake'
                )
            )
            .effect(function* ({ input }) {
                const gateway = yield* PreviewGatewayService
                return yield* gateway.state(input.query.host)
            })
    }

    @Implement(previewGatewayWakeContract)
    wake() {
        return procedure(previewGatewayWakeContract)
            .use(
                accessPublic(
                    'a browser on a preview host has no session; the state names the deployment and a token, and the token authorizes the wake'
                )
            )
            .effect(function* ({ input }) {
                const gateway = yield* PreviewGatewayService
                return yield* gateway.wake(input.deploymentId, input.token)
            })
    }
}
