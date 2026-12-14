import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IncidentPostmortemService } from '../services/incident-postmortem/incident-postmortem.service'

const INCIDENT_ROLES = ['superAdmin', 'admin', 'operator']

const INCIDENT_REASON =
    'incident rows are platform-wide, so the BFF narrows them to the operations roles itself; the runtime reads it composes enforce what the forwarded credentials may see'

/**
 * The postmortem document and its action items.
 *
 * ── WHY THE SAME OPERATOR GATE AS THE INCIDENT ──────────────────────────────
 * A postmortem quotes an incident that is already operator-only, and its action
 * items name people. Answering it to a project member would leak one tenant's
 * outage to another; the audience is the incident audience.
 *
 * ── WHY THE ACTOR IS READ HERE ──────────────────────────────────────────────
 * Approval records WHO approved, and every write records who last changed it. The
 * service takes the id as an argument so each rule is testable without a request.
 */
@Controller()
export class IncidentPostmortemController {
    @Implement(bffContract.inbox.incidentPostmortemGet)
    incidentPostmortemGet() {
        return procedure(bffContract.inbox.incidentPostmortemGet)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.get(input.params.incidentId)
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemCreate)
    incidentPostmortemCreate() {
        return procedure(bffContract.inbox.incidentPostmortemCreate)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.create(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemUpdate)
    incidentPostmortemUpdate() {
        return procedure(bffContract.inbox.incidentPostmortemUpdate)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.update(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemApprove)
    incidentPostmortemApprove() {
        return procedure(bffContract.inbox.incidentPostmortemApprove)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.approve(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId
                )
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemPublish)
    incidentPostmortemPublish() {
        return procedure(bffContract.inbox.incidentPostmortemPublish)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.publish(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId
                )
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemActionCreate)
    incidentPostmortemActionCreate() {
        return procedure(bffContract.inbox.incidentPostmortemActionCreate)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.createAction(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body
                )
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemActionUpdate)
    incidentPostmortemActionUpdate() {
        return procedure(bffContract.inbox.incidentPostmortemActionUpdate)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.updateAction(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.params.actionId,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.inbox.incidentPostmortemActionDelete)
    incidentPostmortemActionDelete() {
        return procedure(bffContract.inbox.incidentPostmortemActionDelete)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const postmortems = yield* IncidentPostmortemService
                return yield* postmortems.deleteAction(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.params.actionId
                )
            })
    }
}
