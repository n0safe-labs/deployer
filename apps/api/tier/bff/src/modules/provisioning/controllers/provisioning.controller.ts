import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ProvisioningService } from '../services/provisioning.service'

/** Provisioning spends money and stores provider credentials: administrators and operators only. */
const PROVISIONING_ROLES = ['superAdmin', 'admin', 'operator'] as const

const DELEGATED =
    'the fleet service owns the cloud accounts, tokens, ownership labels, join token and destroy confirmation; the BFF forwards the caller credentials and re-checks the platform role'

const contract = bffContract.provisioning

/**
 * `/fleet/provision`.
 *
 * Every procedure gates on a platform role before reaching fleet, and fleet re-checks its own
 * access rules on the leg it receives. The BFF composes the overview and options; it does not
 * implement a provisioning rule.
 */
@Controller()
export class ProvisioningController {
    @Implement(contract.overview)
    overview() {
        return procedure(contract.overview)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.overview()
            })
    }

    @Implement(contract.options)
    options() {
        return procedure(contract.options)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.options(
                    input.query.accountId,
                    input.query.region
                )
            })
    }

    @Implement(contract.createAccount)
    createAccount() {
        return procedure(contract.createAccount)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.createAccount(input)
            })
    }

    @Implement(contract.updateAccount)
    updateAccount() {
        return procedure(contract.updateAccount)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.updateAccount(input)
            })
    }

    @Implement(contract.deleteAccount)
    deleteAccount() {
        return procedure(contract.deleteAccount)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.deleteAccount(input.id)
            })
    }

    @Implement(contract.validateAccount)
    validateAccount() {
        return procedure(contract.validateAccount)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.validateAccount(input.id)
            })
    }

    @Implement(contract.accountValidations)
    accountValidations() {
        return procedure(contract.accountValidations)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return {
                    validations: yield* provisioning.accountValidations(
                        input.query.accountId,
                        input.query.limit
                    ),
                }
            })
    }

    @Implement(contract.adoptServer)
    adoptServer() {
        return procedure(contract.adoptServer)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.adoptServer(input)
            })
    }

    @Implement(contract.createServer)
    createServer() {
        return procedure(contract.createServer)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.createServer(input)
            })
    }

    @Implement(contract.destroyServer)
    destroyServer() {
        return procedure(contract.destroyServer)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.destroyServer(input)
            })
    }

    @Implement(contract.reconcile)
    reconcile() {
        return procedure(contract.reconcile)
            .use(requireAuth())
            .use(requirePlatformRole([...PROVISIONING_ROLES]))
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const provisioning = yield* ProvisioningService
                return yield* provisioning.reconcile()
            })
    }
}
