import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { AccessReviewRepository } from '../repositories/access-review.repository'

const DELEGATED_REASON =
    'identity owns access_review_campaign, access_review_item and access_review_event; the BFF verified its caller and delegates access-review store reads and writes'

@Controller()
export class AccessReviewInternalController {
    @Implement(identityInternalContract.insertAccessReviewCampaign)
    insertAccessReviewCampaign() {
        return procedure(identityInternalContract.insertAccessReviewCampaign)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.insertCampaign(input)
            })
    }

    @Implement(identityInternalContract.findAccessReviewCampaign)
    findAccessReviewCampaign() {
        return procedure(identityInternalContract.findAccessReviewCampaign)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.findCampaign(input.id)
            })
    }

    @Implement(identityInternalContract.findAccessReviewCampaignByPrevious)
    findAccessReviewCampaignByPrevious() {
        return procedure(
            identityInternalContract.findAccessReviewCampaignByPrevious
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.findCampaignByPrevious(
                    input.previousCampaignId
                )
            })
    }

    @Implement(identityInternalContract.listAccessReviewCampaigns)
    listAccessReviewCampaigns() {
        return procedure(identityInternalContract.listAccessReviewCampaigns)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.listCampaigns(input)
            })
    }

    @Implement(identityInternalContract.updateAccessReviewCampaign)
    updateAccessReviewCampaign() {
        return procedure(identityInternalContract.updateAccessReviewCampaign)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.updateCampaign(input)
            })
    }

    @Implement(identityInternalContract.insertAccessReviewItems)
    insertAccessReviewItems() {
        return procedure(identityInternalContract.insertAccessReviewItems)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                const inserted = yield* repository.insertItems(
                    input.campaignId,
                    input.rows
                )
                return { inserted }
            })
    }

    @Implement(identityInternalContract.findAccessReviewItems)
    findAccessReviewItems() {
        return procedure(identityInternalContract.findAccessReviewItems)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return {
                    items: [
                        ...(yield* repository.findItems(input.campaignId)),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.findAccessReviewItem)
    findAccessReviewItem() {
        return procedure(identityInternalContract.findAccessReviewItem)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.findItem(
                    input.campaignId,
                    input.itemId
                )
            })
    }

    @Implement(identityInternalContract.setAccessReviewItemDecision)
    setAccessReviewItemDecision() {
        return procedure(
            identityInternalContract.setAccessReviewItemDecision
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.setDecision(input)
            })
    }

    @Implement(identityInternalContract.markAccessReviewItemApplied)
    markAccessReviewItemApplied() {
        return procedure(
            identityInternalContract.markAccessReviewItemApplied
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                yield* repository.markApplied(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.markAccessReviewItemFailed)
    markAccessReviewItemFailed() {
        return procedure(identityInternalContract.markAccessReviewItemFailed)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                yield* repository.markFailed(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.accessReviewItemFacts)
    accessReviewItemFacts() {
        return procedure(identityInternalContract.accessReviewItemFacts)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return {
                    facts: [
                        ...(yield* repository.itemFactsFor(
                            input.campaignIds
                        )),
                    ],
                }
            })
    }

    @Implement(identityInternalContract.insertAccessReviewEvent)
    insertAccessReviewEvent() {
        return procedure(identityInternalContract.insertAccessReviewEvent)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                yield* repository.insertEvent(input)
                return { ok: true as const }
            })
    }

    @Implement(identityInternalContract.accessReviewSignals)
    accessReviewSignals() {
        return procedure(identityInternalContract.accessReviewSignals)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* () {
                const repository = yield* AccessReviewRepository
                return yield* repository.listAccessReviewSignals()
            })
    }

    @Implement(identityInternalContract.accessReviewSummary)
    accessReviewSummary() {
        return procedure(identityInternalContract.accessReviewSummary)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.accessReviewSummary(input)
            })
    }

    @Implement(identityInternalContract.accessReviewSubjectRows)
    accessReviewSubjectRows() {
        return procedure(identityInternalContract.accessReviewSubjectRows)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.readSubjectRows(input)
            })
    }

    @Implement(identityInternalContract.accessReviewOpen)
    accessReviewOpen() {
        return procedure(identityInternalContract.accessReviewOpen)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* AccessReviewRepository
                return yield* repository.openReviewForSubject(input)
            })
    }
}
