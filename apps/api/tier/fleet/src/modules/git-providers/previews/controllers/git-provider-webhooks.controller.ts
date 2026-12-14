/**
 * The one webhook ingress every git provider delivers to.
 *
 * The body parser keeps the EXACT signed bytes on the request; the lifecycle
 * verifies the provider's signature against the stored connections first, then
 * parses and applies. An unverified delivery is a 401 (`FleetUnauthorized`)
 * and nothing is written; a provider event this surface does not act on is a
 * 200 with no previews.
 */
import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { gitProvidersContract } from '@deployer/fleet-contracts/modules/git-providers/index'
import { accessPublic, procedure } from '@deployer/nest-effect'

import { PreviewLifecycleService } from '../services/preview-lifecycle/preview-lifecycle.service'

@Controller()
export class GitProviderWebhooksController {
    @Implement(gitProvidersContract.webhook)
    webhook() {
        return procedure(gitProvidersContract.webhook)
            .use(
                accessPublic(
                    'a git provider calls this route with no session; the lifecycle verifies its signature over the raw body before anything is dispatched'
                )
            )
            .effect(function* ({ input, context }) {
                // The raw bytes the provider signed; re-serializing the parsed
                // body would lose key order, whitespace and escapes.
                const rawBody = (
                    context.request as unknown as { rawBody?: Buffer }
                ).rawBody
                const lifecycle = yield* PreviewLifecycleService
                return yield* lifecycle.handleVerifiedWebhook(
                    input.params.provider,
                    // No decodable headers is an empty bag: verification then
                    // fails closed (401) instead of trusting the body.
                    input.headers ?? {},
                    rawBody,
                    input.body
                )
            })
    }
}
