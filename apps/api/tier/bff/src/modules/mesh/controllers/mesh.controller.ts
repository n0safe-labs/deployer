import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { meshContract } from '@deployer/fleet-contracts'
import { accessPublic, procedure } from '@deployer/nest-effect'
import { publicAccess } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ServiceClients } from '@/clients/service-clients'

/**
 * `mesh.describe` — "what would this token admit?", answered without consuming it.
 *
 * Public by design: a laptop that has not joined the mesh has no session, and the
 * invite token is the only key it holds. The fleet service owns the admission
 * record; this procedure is a typed client call, not a second implementation.
 */
@Controller()
export class MeshController {
    @Implement(bffContract.mesh.describe)
    describe() {
        return procedure(bffContract.mesh.describe)
            .use(publicAccess())
            .use(
                accessPublic(
                    'a laptop joining the mesh has no session yet; the invite token is the only key it holds'
                )
            )
            .effect(function* ({ input }) {
                const clients = yield* ServiceClients
                const mesh = clients.effectFor('fleet', meshContract)
                return yield* mesh.describeAdmission({ token: input.token })
            })
    }
}
