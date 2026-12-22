import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffSecretRotationContract } from '@deployer/bff-contracts/modules/secret-rotation/secret-rotation'
import {
    accessDelegated,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { platformAuditActor } from '../../platform-audit/platform-audit.actor'
import { SecretAccess } from '../secret-rotation.access'
import { SecretRotationService } from '../services/secret-rotation.service'

/** Platform configuration: a policy can rotate production credentials. */
const MANAGEMENT_ROLES = ['superAdmin', 'admin', 'operator'] as const

/** A revealed credential is the one destructive read: admins only. */
const REVEAL_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the policies, the leader lease, the run ledger and the sealed one-time credential; the BFF forwards the caller, re-checks the platform role and gates a reveal on a critical passkey step-up'

const contract = bffSecretRotationContract

/**
 * `/secret-rotation`.
 *
 * Reads and writes are platform-operator actions. The reveal additionally asks
 * identity for a critical step-up and is limited to admins on both sides of the
 * boundary; the controller passes the credential response straight through and
 * never logs it.
 */
@Controller()
export class SecretRotationController {
    @Implement(contract.policies.list)
    list() {
        return procedure(contract.policies.list)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.list(input.query)
            })
    }

    @Implement(contract.policies.create)
    create() {
        return procedure(contract.policies.create)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.create(
                    platformAuditActor(context.auth.requireAuth().user),
                    input
                )
            })
    }

    @Implement(contract.policies.get)
    get() {
        return procedure(contract.policies.get)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.get(input.params.policyId)
            })
    }

    @Implement(contract.policies.update)
    update() {
        return procedure(contract.policies.update)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.update(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.policyId,
                    input.body
                )
            })
    }

    @Implement(contract.policies.delete)
    delete() {
        return procedure(contract.policies.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.remove(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.policyId
                )
            })
    }

    @Implement(contract.policies.rotateNow)
    rotateNow() {
        return procedure(contract.policies.rotateNow)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ context, input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.rotateNow(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.policyId
                )
            })
    }

    @Implement(contract.policies.runs)
    runs() {
        return procedure(contract.policies.runs)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.runs(
                    input.params.policyId,
                    input.query.limit
                )
            })
    }

    @Implement(contract.policies.leases)
    leases() {
        return procedure(contract.policies.leases)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.leases(
                    input.params.policyId,
                    input.query.limit
                )
            })
    }

    @Implement(contract.leases.reveal)
    reveal() {
        return procedure(contract.leases.reveal)
            .use(requireAuth())
            .use(requirePlatformRole([...REVEAL_ROLES]))
            .use(accessRequired(SecretAccess.can('reveal')))
            .effect(function* ({ context, input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.reveal(
                    platformAuditActor(context.auth.requireAuth().user),
                    input.params.leaseId
                )
            })
    }

    @Implement(contract.health)
    health() {
        return procedure(contract.health)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const rotation = yield* SecretRotationService
                return yield* rotation.health()
            })
    }
}
