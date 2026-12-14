import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'

import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { StatusPageService } from '../services/status-page.service'

const contract = bffContract.statusPage

const PUBLIC_REASON =
    'a status page exists to be read by people who are not signed in; the payload carries no ids, hosts, variables or user data'

const CHECKS_REASON =
    'fleet enforces edge read/manage and its operator roles on the checks procedures; the BFF forwards the caller credentials'

const PREVIEW_REASON =
    'the preview, the address reservation and the cache clear all read the caller’s own group tree through the project service, which decides access; the response is the same redacted projection the anonymous page serves'

/**
 * The published status page, and the settings screen's synthetic checks.
 *
 * The public read resolves the published root itself and answers 404 for a disabled page
 * or a slug that matches no published root; it never forwards the visitor's credentials
 * because there may be none. The checks reads are authenticated and delegated: fleet
 * decides what the caller may see and change, and the BFF only forwards.
 */
@Controller()
export class StatusPageController {
    @Implement(contract.get)
    get() {
        return procedure(contract.get)
            .use(publicAccess())
            .use(accessPublic(PUBLIC_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.get(input.params.slug)
            })
    }

    @Implement(contract.preview)
    preview() {
        return procedure(contract.preview)
            .use(requireAuth())
            .use(accessDelegated(PREVIEW_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.preview(input)
            })
    }

    @Implement(contract.validate)
    validate() {
        return procedure(contract.validate)
            .use(requireAuth())
            .use(accessDelegated(PREVIEW_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.validate(input)
            })
    }

    @Implement(contract.invalidate)
    invalidate() {
        return procedure(contract.invalidate)
            .use(requireAuth())
            .use(accessDelegated(PREVIEW_REASON))
            .effect(function* ({ context, input }) {
                const statusPage = yield* StatusPageService
                const { user } = context.auth.requireAuth()
                return yield* statusPage.invalidate(input, {
                    userId: user.id,
                    label: user.name.trim() || user.email || user.id,
                })
            })
    }

    @Implement(contract.checks)
    checks() {
        return procedure(contract.checks)
            .use(requireAuth())
            .use(accessDelegated(CHECKS_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.checks(
                    input.serviceIds === undefined ||
                        input.serviceIds.length === 0
                        ? undefined
                        : input.serviceIds
                )
            })
    }

    @Implement(contract.refreshChecks)
    refreshChecks() {
        return procedure(contract.refreshChecks)
            .use(requireAuth())
            .use(accessDelegated(CHECKS_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.refreshChecks(
                    input.serviceIds === undefined ||
                        input.serviceIds.length === 0
                        ? undefined
                        : input.serviceIds
                )
            })
    }

    @Implement(contract.setCheck)
    setCheck() {
        return procedure(contract.setCheck)
            .use(requireAuth())
            .use(accessDelegated(CHECKS_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.setCheck(
                    input.params.serviceId,
                    input.body.enabled
                )
            })
    }

    // ── Persisted incidents (authenticated, tree-verified in the service) ────

    @Implement(contract.incidentsList)
    incidentsList() {
        return procedure(contract.incidentsList)
            .use(requireAuth())
            .use(accessDelegated(PREVIEW_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.listIncidents(input.rootId)
            })
    }

    @Implement(contract.incidentCreate)
    incidentCreate() {
        return procedure(contract.incidentCreate)
            .use(requireAuth())
            .use(accessDelegated(PREVIEW_REASON))
            .effect(function* ({ context, input }) {
                const statusPage = yield* StatusPageService
                const { user } = context.auth.requireAuth()
                return yield* statusPage.createIncident(input, user.id)
            })
    }

    @Implement(contract.incidentUpdateCreate)
    incidentUpdateCreate() {
        return procedure(contract.incidentUpdateCreate)
            .use(requireAuth())
            .use(accessDelegated(PREVIEW_REASON))
            .effect(function* ({ context, input }) {
                const statusPage = yield* StatusPageService
                const { user } = context.auth.requireAuth()
                return yield* statusPage.createIncidentUpdate(input, user.id)
            })
    }

    // ── Subscriptions (public: the hashed-token link is the credential) ─────

    @Implement(contract.subscribe)
    subscribe() {
        return procedure(contract.subscribe)
            .use(publicAccess())
            .use(accessPublic(PUBLIC_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.subscribe(
                    input.params.slug,
                    input.body
                )
            })
    }

    @Implement(contract.confirmSubscription)
    confirmSubscription() {
        return procedure(contract.confirmSubscription)
            .use(publicAccess())
            .use(accessPublic(PUBLIC_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.confirmSubscription(input.token)
            })
    }

    @Implement(contract.unsubscribe)
    unsubscribe() {
        return procedure(contract.unsubscribe)
            .use(publicAccess())
            .use(accessPublic(PUBLIC_REASON))
            .effect(function* ({ input }) {
                const statusPage = yield* StatusPageService
                return yield* statusPage.unsubscribe(input.token)
            })
    }
}
