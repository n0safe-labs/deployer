import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import {
    accessDelegated,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import { secretRotationContract } from '@deployer/runtime-contracts/modules/secret-rotation'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { SecretAccess } from '../secret-rotation.access'
import { SecretRotationService } from '../services/secret-rotation.service'

/** Platform configuration: a policy can rotate production credentials. */
const MANAGEMENT_ROLES = ['superAdmin', 'admin', 'operator'] as const

/** A revealed credential is the one destructive read: admins only. */
const REVEAL_ROLES = ['superAdmin', 'admin'] as const

const DELEGATED =
    'the runtime owns the policies, the leader lease, the run ledger and the sealed one-time credential; the BFF forwards the caller and re-checks the platform role'

/** The caller id from a session-authenticated procedure. */
function callerId(context: {
    readonly auth: { readonly user: { readonly id: string } }
}): string {
    return context.auth.user.id
}

/**
 * `/secret-rotation`.
 *
 * Reads and writes are platform-operator actions: a policy has no project
 * scope, because it exists to rotate credentials the platform owns. A peer with
 * no user session never reaches this controller — the project and identity
 * procedures are the system-actor surface, and they answer to the runtime's
 * signed claim.
 */
@Controller()
export class SecretRotationController {
    @Implement(secretRotationContract.policies.list)
    list() {
        return procedure(secretRotationContract.policies.list)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.listPolicies(input.query)
            })
    }

    @Implement(secretRotationContract.policies.create)
    create() {
        return procedure(secretRotationContract.policies.create)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.createPolicy(
                    input,
                    callerId(context),
                    new Date()
                )
            })
    }

    @Implement(secretRotationContract.policies.get)
    get() {
        return procedure(secretRotationContract.policies.get)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.getPolicy(input.params.policyId)
            })
    }

    @Implement(secretRotationContract.policies.update)
    update() {
        return procedure(secretRotationContract.policies.update)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.updatePolicy(
                    input.params.policyId,
                    input.body,
                    new Date()
                )
            })
    }

    @Implement(secretRotationContract.policies.delete)
    delete() {
        return procedure(secretRotationContract.policies.delete)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.deletePolicy(
                    input.params.policyId,
                    new Date()
                )
            })
    }

    @Implement(secretRotationContract.policies.rotateNow)
    rotateNow() {
        return procedure(secretRotationContract.policies.rotateNow)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input, context }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.rotateNow(
                    input.params.policyId,
                    callerId(context),
                    new Date()
                )
            })
    }

    @Implement(secretRotationContract.policies.runs)
    listRuns() {
        return procedure(secretRotationContract.policies.runs)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.listRuns(
                    input.params.policyId,
                    input.query.limit
                )
            })
    }

    @Implement(secretRotationContract.policies.leases)
    listLeases() {
        return procedure(secretRotationContract.policies.leases)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.listLeases(
                    input.params.policyId,
                    input.query.limit
                )
            })
    }

    /**
     * The one procedure that answers with a credential. The service refuses a
     * second reveal and writes an audit run row; nothing here logs the answer.
     */
    @Implement(secretRotationContract.leases.reveal)
    reveal() {
        return procedure(secretRotationContract.leases.reveal)
            .use(requireAuth())
            .use(requirePlatformRole([...REVEAL_ROLES]))
            .use(accessRequired(SecretAccess.can('reveal')))
            .effect(function* ({ input, context }) {
                const rotation = yield* SecretRotationService
                return yield* rotation.revealLease(
                    input.params.leaseId,
                    callerId(context),
                    new Date()
                )
            })
    }

    @Implement(secretRotationContract.health)
    health() {
        return procedure(secretRotationContract.health)
            .use(requireAuth())
            .use(requirePlatformRole([...MANAGEMENT_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const rotation = yield* SecretRotationService
                return yield* rotation.health(new Date())
            })
    }
}
