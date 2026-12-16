import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { cloudContract } from '@deployer/fleet-contracts'
import { accessRequired, procedure } from '@deployer/nest-effect'
import {
    requireAuth,
    requirePlatformRole,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { Cloud } from '../../../core/access/fleet.resources'
import { CloudAccountsService } from '../services/cloud-accounts/cloud-accounts.service'
import { CloudProvisioningService } from '../services/cloud-provisioning/cloud-provisioning.service'

/** A cloud credential and a machine that costs money: every procedure is an operator act. */
const CLOUD_OPERATOR_ROLES = ['superAdmin', 'admin', 'operator']

@Controller()
export class CloudController {
    @Implement(cloudContract.accounts.list)
    listAccounts() {
        return procedure(cloudContract.accounts.list)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* () {
                const accounts = yield* CloudAccountsService
                return { accounts: yield* accounts.list() }
            })
    }

    @Implement(cloudContract.accounts.create)
    createAccount() {
        return procedure(cloudContract.accounts.create)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('write')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const accounts = yield* CloudAccountsService
                return yield* accounts.create(input)
            })
    }

    @Implement(cloudContract.accounts.update)
    updateAccount() {
        return procedure(cloudContract.accounts.update)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('write')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const accounts = yield* CloudAccountsService
                return yield* accounts.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(cloudContract.accounts.delete)
    deleteAccount() {
        return procedure(cloudContract.accounts.delete)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('write')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const accounts = yield* CloudAccountsService
                return yield* accounts.remove(input.params.id)
            })
    }

    @Implement(cloudContract.accounts.validate)
    validateAccount() {
        return procedure(cloudContract.accounts.validate)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const accounts = yield* CloudAccountsService
                return yield* accounts.validate(input.params.id)
            })
    }

    @Implement(cloudContract.accounts.validations)
    listAccountValidations() {
        return procedure(cloudContract.accounts.validations)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const accounts = yield* CloudAccountsService
                return {
                    validations: yield* accounts.listValidations(
                        input.params.id,
                        input.query.limit
                    ),
                }
            })
    }

    @Implement(cloudContract.regions)
    listRegions() {
        return procedure(cloudContract.regions)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const provisioning = yield* CloudProvisioningService
                return {
                    regions: yield* provisioning.listRegions(
                        input.query.accountId
                    ),
                }
            })
    }

    @Implement(cloudContract.sizes)
    listSizes() {
        return procedure(cloudContract.sizes)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const provisioning = yield* CloudProvisioningService
                return {
                    sizes: yield* provisioning.listSizes(
                        input.query.accountId,
                        input.query.region
                    ),
                }
            })
    }

    @Implement(cloudContract.images)
    listImages() {
        return procedure(cloudContract.images)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const provisioning = yield* CloudProvisioningService
                return {
                    images: yield* provisioning.listImages(
                        input.query.accountId,
                        input.query.region
                    ),
                }
            })
    }

    @Implement(cloudContract.servers.list)
    listServers() {
        return procedure(cloudContract.servers.list)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* () {
                const provisioning = yield* CloudProvisioningService
                return { servers: yield* provisioning.listServers() }
            })
    }

    @Implement(cloudContract.servers.create)
    createServer() {
        return procedure(cloudContract.servers.create)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('operate')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const provisioning = yield* CloudProvisioningService
                return yield* provisioning.createServer(input)
            })
    }

    @Implement(cloudContract.servers.adopt)
    adoptServer() {
        return procedure(cloudContract.servers.adopt)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('operate')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const provisioning = yield* CloudProvisioningService
                return yield* provisioning.adoptServer(input)
            })
    }

    @Implement(cloudContract.servers.destroy)
    destroyServer() {
        return procedure(cloudContract.servers.destroy)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('operate')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* ({ input }) {
                const provisioning = yield* CloudProvisioningService
                return yield* provisioning.destroyServer(
                    input.serverId,
                    input.confirm
                )
            })
    }

    @Implement(cloudContract.servers.reconcile)
    reconcileServers() {
        return procedure(cloudContract.servers.reconcile)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('operate')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* () {
                const provisioning = yield* CloudProvisioningService
                return yield* provisioning.reconcile()
            })
    }

    @Implement(cloudContract.joinReadiness)
    joinReadiness() {
        return procedure(cloudContract.joinReadiness)
            .use(requireAuth())
            .use(accessRequired(Cloud.can('read')))
            .use(requirePlatformRole(CLOUD_OPERATOR_ROLES))
            .effect(function* () {
                const provisioning = yield* CloudProvisioningService
                return yield* provisioning.joinReadiness()
            })
    }
}
