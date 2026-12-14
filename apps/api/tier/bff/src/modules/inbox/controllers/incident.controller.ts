import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IncidentService } from '../services/incident/incident.service'

const INCIDENT_ROLES = ['superAdmin', 'admin', 'operator']

const INCIDENT_REASON =
    'incident rows are platform-wide, so the BFF narrows them to the operations roles itself; the runtime reads it composes enforce what the forwarded credentials may see'

/**
 * The incident ledger and detail.
 *
 * ── WHY THIS IS OPERATOR-ONLY ───────────────────────────────────────────────
 * The incident rows are platform-wide (the notification dispatcher pages whoever is on call), so
 * no project membership can narrow them. Answering them to any session would leak one tenant's
 * outage to another; the whole set is the operations roles, the same audience as the inbox's
 * blocking rows.
 *
 * ── WHY THE ACTOR IS READ HERE ──────────────────────────────────────────────
 * Notes and acknowledgements are attributed to a person, and the session is the only place that
 * person exists. The service takes the id as an argument so every write is testable without a
 * request.
 */
@Controller()
export class IncidentController {
    @Implement(bffContract.inbox.incidentList)
    incidentList() {
        return procedure(bffContract.inbox.incidentList)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ input }) {
                const incidents = yield* IncidentService
                return yield* incidents.list({
                    state: input.query.state,
                    severity: input.query.severity,
                    serviceId: input.query.serviceId,
                    since: input.query.since,
                    sortBy: input.query.sortBy,
                    sortDirection: input.query.sortDirection,
                    limit: input.query.limit,
                    offset: input.query.offset,
                })
            })
    }

    @Implement(bffContract.inbox.incidentGet)
    incidentGet() {
        return procedure(bffContract.inbox.incidentGet)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ input }) {
                const incidents = yield* IncidentService
                return yield* incidents.get(input.params.incidentId)
            })
    }

    @Implement(bffContract.inbox.incidentAck)
    incidentAck() {
        return procedure(bffContract.inbox.incidentAck)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const incidents = yield* IncidentService
                return yield* incidents.ack(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId
                )
            })
    }

    @Implement(bffContract.inbox.incidentNote)
    incidentNote() {
        return procedure(bffContract.inbox.incidentNote)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const incidents = yield* IncidentService
                return yield* incidents.note(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body.body
                )
            })
    }

    @Implement(bffContract.inbox.incidentClose)
    incidentClose() {
        return procedure(bffContract.inbox.incidentClose)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ context, input }) {
                const incidents = yield* IncidentService
                return yield* incidents.close(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body?.reason
                )
            })
    }

    @Implement(bffContract.inbox.incidentVerify)
    incidentVerify() {
        return procedure(bffContract.inbox.incidentVerify)
            .use(requireAuth())
            .use(requirePlatformRole([...INCIDENT_ROLES]))
            .use(accessDelegated(INCIDENT_REASON))
            .effect(function* ({ input }) {
                const incidents = yield* IncidentService
                return yield* incidents.verify(input.params.incidentId)
            })
    }
}
