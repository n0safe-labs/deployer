/**
 * G09 — operator endpoints for persisted preview protection bindings.
 *
 * Dedicated controller kept out of the G07-owned previews controller/module
 * files; mount it beside PreviewsController (see report snippet). Views never
 * return a token or token hash; the service validates the real Traefik
 * middleware definition and auth-provider ref before persisting.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { previewProtectionBindingsContract } from '@deployer/fleet-contracts/modules/previews/protection'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { PreviewBindingService } from './preview-binding.service'

const PROJECT_SCOPE_REASON =
    "fleet narrows the binding to the caller's projects through the peer claim; the BFF has already scoped the caller's project access"

@Controller()
export class PreviewProtectionController {
    @Implement(previewProtectionBindingsContract.list)
    list() {
        return procedure(previewProtectionBindingsContract.list)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.listProtectionBindings(
                    input.query.serviceId
                )
            })
    }

    @Implement(previewProtectionBindingsContract.upsert)
    upsert() {
        return procedure(previewProtectionBindingsContract.upsert)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input, context }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.upsertProtectionBinding(
                    input,
                    context.auth.user.id
                )
            })
    }

    @Implement(previewProtectionBindingsContract.remove)
    remove() {
        return procedure(previewProtectionBindingsContract.remove)
            .use(requireAuth())
            .use(accessDelegated(PROJECT_SCOPE_REASON))
            .effect(function* ({ input }) {
                const bindings = yield* PreviewBindingService
                return yield* bindings.removeProtectionBinding(
                    input.params.id,
                    input.body.confirm
                )
            })
    }
}
