import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { identityInternalContract } from '@deployer/identity-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import { requireSystemActor } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IncidentPostmortemRepository } from '../repositories/incident-postmortem.repository'

const DELEGATED_REASON =
    'identity owns incident_postmortems and incident_postmortem_actions; the BFF verified its caller and delegates postmortem store reads and writes'

@Controller()
export class IncidentPostmortemInternalController {
    @Implement(identityInternalContract.findIncidentPostmortem)
    findIncidentPostmortem() {
        return procedure(identityInternalContract.findIncidentPostmortem)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.findByIncidentId(input)
            })
    }

    @Implement(identityInternalContract.insertIncidentPostmortem)
    insertIncidentPostmortem() {
        return procedure(identityInternalContract.insertIncidentPostmortem)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.insert(input)
            })
    }

    @Implement(identityInternalContract.updateIncidentPostmortem)
    updateIncidentPostmortem() {
        return procedure(identityInternalContract.updateIncidentPostmortem)
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.update(input)
            })
    }

    @Implement(identityInternalContract.listIncidentPostmortemActions)
    listIncidentPostmortemActions() {
        return procedure(
            identityInternalContract.listIncidentPostmortemActions
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.listActions(input)
            })
    }

    @Implement(identityInternalContract.insertIncidentPostmortemAction)
    insertIncidentPostmortemAction() {
        return procedure(
            identityInternalContract.insertIncidentPostmortemAction
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.insertAction(input)
            })
    }

    @Implement(identityInternalContract.updateIncidentPostmortemAction)
    updateIncidentPostmortemAction() {
        return procedure(
            identityInternalContract.updateIncidentPostmortemAction
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.updateAction(input)
            })
    }

    @Implement(identityInternalContract.deleteIncidentPostmortemAction)
    deleteIncidentPostmortemAction() {
        return procedure(
            identityInternalContract.deleteIncidentPostmortemAction
        )
            .use(requireSystemActor('identity'))
            .use(accessDelegated(DELEGATED_REASON))
            .effect(function* ({ input }) {
                const repository = yield* IncidentPostmortemRepository
                return yield* repository.deleteAction(input)
            })
    }
}
