import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import type { PlatformRole } from '@deployer/auth'
import { bffIncidentContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import {
    requireAuth,
    requirePlatformRole,
} from '@/core/modules/auth/orpc/middlewares'

import { IncidentService } from '../services/incident.service'

/**
 * The incident surface (`35`).
 *
 * ── WHY THIS IS OPERATOR-ONLY ───────────────────────────────────────────────
 * The incident rows are platform-wide (the notification dispatcher pages whoever is on
 * call), so no project membership can narrow them. Answering them to any session would
 * leak one tenant's outage to another; the whole namespace is therefore the operations
 * role, the same audience as the inbox's blocking rows.
 *
 * ── WHY THE ACTOR IS READ HERE ──────────────────────────────────────────────
 * Notes and acknowledgements are attributed to a person, and the session is the only
 * place that person exists. The service takes the id as an argument so every write is
 * testable without a request.
 */
@Controller()
export class IncidentController {
    private static readonly INCIDENT_PLATFORM_ROLES: readonly PlatformRole[] = [
        'superAdmin',
        'admin',
        'operator',
    ]

    @Implement(bffIncidentContract.list)
    list() {
        return procedure(bffIncidentContract.list)
            .use(requireAuth())
            .use(
                requirePlatformRole([
                    ...IncidentController.INCIDENT_PLATFORM_ROLES,
                ])
            )
            .effect(function* ({ input }) {
                const incidents = yield* IncidentService
                return yield* incidents.list({
                    state: input.query.state,
                    severity: input.query.severity,
                    serviceId: input.query.serviceId,
                    since: input.query.since,
                    limit: input.query.limit,
                    offset: input.query.offset,
                })
            })
    }

    @Implement(bffIncidentContract.get)
    get() {
        return procedure(bffIncidentContract.get)
            .use(requireAuth())
            .use(
                requirePlatformRole([
                    ...IncidentController.INCIDENT_PLATFORM_ROLES,
                ])
            )
            .effect(function* ({ input }) {
                const incidents = yield* IncidentService
                return yield* incidents.get(input.params.incidentId)
            })
    }

    @Implement(bffIncidentContract.ack)
    ack() {
        return procedure(bffIncidentContract.ack)
            .use(requireAuth())
            .use(
                requirePlatformRole([
                    ...IncidentController.INCIDENT_PLATFORM_ROLES,
                ])
            )
            .effect(function* ({ context, input }) {
                const incidents = yield* IncidentService
                return yield* incidents.ack(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId
                )
            })
    }

    @Implement(bffIncidentContract.note)
    note() {
        return procedure(bffIncidentContract.note)
            .use(requireAuth())
            .use(
                requirePlatformRole([
                    ...IncidentController.INCIDENT_PLATFORM_ROLES,
                ])
            )
            .effect(function* ({ context, input }) {
                const incidents = yield* IncidentService
                return yield* incidents.note(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body.body
                )
            })
    }

    @Implement(bffIncidentContract.close)
    close() {
        return procedure(bffIncidentContract.close)
            .use(requireAuth())
            .use(
                requirePlatformRole([
                    ...IncidentController.INCIDENT_PLATFORM_ROLES,
                ])
            )
            .effect(function* ({ context, input }) {
                const incidents = yield* IncidentService
                return yield* incidents.close(
                    context.auth.requireAuth().user.id,
                    input.params.incidentId,
                    input.body?.reason
                )
            })
    }

    @Implement(bffIncidentContract.verify)
    verify() {
        return procedure(bffIncidentContract.verify)
            .use(requireAuth())
            .use(
                requirePlatformRole([
                    ...IncidentController.INCIDENT_PLATFORM_ROLES,
                ])
            )
            .effect(function* ({ input }) {
                const incidents = yield* IncidentService
                return yield* incidents.verify(input.params.incidentId)
            })
    }
}
