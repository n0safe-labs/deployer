import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IncidentWriteRepository } from '../incident-writes/incident-write.repository'

/**
 * Identity owns the incident and escalation rows; the BFF verified its caller and
 * asks identity to resolve incidents or acknowledge/resolve escalations. Delegated,
 * never public.
 */
const DELEGATED_REASON =
    'identity owns notification_incidents and notification_incident_escalations; the BFF verified its caller and delegates incident/escalation state updates to identity'

/**
 * The peer write surface for incident state.
 *
 * ── WHY THESE HANDLERS ARE NOT IN `auditContract` ───────────────────────────
 * Every call needs a signed system-actor claim addressed to identity; these are
 * service-to-service writes, not a public audit surface.
 *
 * ── NO INJECTION ───────────────────────────────────────────────────────────
 * `.effect()` resolves `IncidentWriteRepository` from `effect/context`, which the
 * audit module declares as a provider.
 */
@Controller()
export class IdentityIncidentInternalController {
    @Implement(identityInternalContract.resolveIncidentRows)
    resolveIncidentRows() {
        return procedure(identityInternalContract.resolveIncidentRows)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const incidents = yield* IncidentWriteRepository
                return yield* incidents.resolveIncidentRows(
                    input.incidentRowIds
                )
            })
    }

    @Implement(identityInternalContract.acknowledgeIncidentEscalations)
    acknowledgeIncidentEscalations() {
        return procedure(identityInternalContract.acknowledgeIncidentEscalations)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const incidents = yield* IncidentWriteRepository
                return yield* incidents.acknowledgeIncidentEscalations(
                    input.resourceKey,
                    input.userId,
                    new Date(input.at)
                )
            })
    }

    @Implement(identityInternalContract.resolveIncidentEscalations)
    resolveIncidentEscalations() {
        return procedure(identityInternalContract.resolveIncidentEscalations)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const incidents = yield* IncidentWriteRepository
                return yield* incidents.resolveIncidentEscalations(
                    input.resourceKey,
                    new Date(input.at)
                )
            })
    }
}
