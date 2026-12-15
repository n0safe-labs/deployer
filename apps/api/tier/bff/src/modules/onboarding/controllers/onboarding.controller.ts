import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { onboardingContract } from '@deployer/bff-contracts/modules/onboarding'
import { accessDelegated, accessSelf, procedure } from '@deployer/nest-effect'
import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'


import { OnboardingService } from '../services/onboarding.service'

const SELF_REASON =
    'onboarding progress and sweep runs are keyed by the caller’s own id and active organization, taken from the session and the tenant edge and never from the request'

const GUIDED_REASON =
    'the guide creates through the project and template services, which decide who may create there; the BFF forwards the caller’s credentials and only records its own progress row'

/**
 * The first-run surface: state, the guided steps, dismissal and the sweep.
 *
 * The actor is read here, the only place the session exists: the user id
 * from the verified session, the organization from the tenant context the
 * edge seeded. No procedure accepts either from its input.
 */
@Controller()
export class OnboardingController {
    @Implement(onboardingContract.state)
    state() {
        return procedure(onboardingContract.state)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const onboarding = yield* OnboardingService
                return yield* onboarding.state({
                    userId: context.auth.requireAuth().user.id,
                    organizationId: currentOrganizationId(),
                })
            })
    }

    @Implement(onboardingContract.runGuidedStep)
    runGuidedStep() {
        return procedure(onboardingContract.runGuidedStep)
            .use(requireAuth())
            .use(accessDelegated(GUIDED_REASON))
            .effect(function* ({ context, input }) {
                const onboarding = yield* OnboardingService
                return yield* onboarding.runGuidedStep(
                    {
                        userId: context.auth.requireAuth().user.id,
                        organizationId: currentOrganizationId(),
                    },
                    input.stepId
                )
            })
    }

    @Implement(onboardingContract.dismissGuide)
    dismissGuide() {
        return procedure(onboardingContract.dismissGuide)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const onboarding = yield* OnboardingService
                return yield* onboarding.dismissGuide({
                    userId: context.auth.requireAuth().user.id,
                    organizationId: currentOrganizationId(),
                })
            })
    }

    @Implement(onboardingContract.runHealthSweep)
    runHealthSweep() {
        return procedure(onboardingContract.runHealthSweep)
            .use(requireAuth())
            .use(accessSelf(SELF_REASON, ({ context }) => context.auth.user.id))
            .effect(function* ({ context }) {
                const onboarding = yield* OnboardingService
                return yield* onboarding.runHealthSweep({
                    userId: context.auth.requireAuth().user.id,
                    organizationId: currentOrganizationId(),
                })
            })
    }
}
