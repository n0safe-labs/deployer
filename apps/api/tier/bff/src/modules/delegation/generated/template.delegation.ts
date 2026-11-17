/**
 * The `template` surface (FEAT-001), delegated to `project`.
 *
 * The BFF mounts the contract; `svc-project` owns the rows and the install
 * orchestration. Same shape as the generated delegation: one typed client
 * bound to the namespace contract.
 */

import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { templateContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { ServiceClients } from '../../../clients/service-clients'

@Controller()
export class TemplateDelegationController {
    @Implement(templateContract.list)
    list() {
        return procedure(templateContract.list).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients.effectFor('project', templateContract).list(input)
        })
    }

    @Implement(templateContract.findById)
    findById() {
        return procedure(templateContract.findById).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .findById(input)
        })
    }

    @Implement(templateContract.create)
    create() {
        return procedure(templateContract.create).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .create(input)
        })
    }

    @Implement(templateContract.update)
    update() {
        return procedure(templateContract.update).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .update(input)
        })
    }

    @Implement(templateContract.delete)
    delete() {
        return procedure(templateContract.delete).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .delete(input)
        })
    }

    @Implement(templateContract.getCompatibilityMatrix)
    getCompatibilityMatrix() {
        return procedure(templateContract.getCompatibilityMatrix).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .getCompatibilityMatrix(input)
            }
        )
    }

    @Implement(templateContract.validateCompatibility)
    validateCompatibility() {
        return procedure(templateContract.validateCompatibility).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .validateCompatibility(input)
            }
        )
    }

    @Implement(templateContract.validate)
    validate() {
        return procedure(templateContract.validate).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .validate(input)
        })
    }

    @Implement(templateContract.validateStructural)
    validateStructural() {
        return procedure(templateContract.validateStructural).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .validateStructural(input)
            }
        )
    }

    @Implement(templateContract.validateSemantic)
    validateSemantic() {
        return procedure(templateContract.validateSemantic).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .validateSemantic(input)
            }
        )
    }

    @Implement(templateContract.validateSet)
    validateSet() {
        return procedure(templateContract.validateSet).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .validateSet(input)
        })
    }

    @Implement(templateContract.resolve)
    resolve() {
        return procedure(templateContract.resolve).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .resolve(input)
        })
    }

    @Implement(templateContract.resolveSet)
    resolveSet() {
        return procedure(templateContract.resolveSet).effect(function* ({
            input,
        }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .resolveSet(input)
        })
    }

    @Implement(templateContract.listVersionMigrations)
    listVersionMigrations() {
        return procedure(templateContract.listVersionMigrations).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .listVersionMigrations(input)
            }
        )
    }

    @Implement(templateContract.previewVersionMigration)
    previewVersionMigration() {
        return procedure(templateContract.previewVersionMigration).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .previewVersionMigration(input)
            }
        )
    }

    @Implement(templateContract.applyVersionMigration)
    applyVersionMigration() {
        return procedure(templateContract.applyVersionMigration).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .applyVersionMigration(input)
            }
        )
    }

    @Implement(templateContract.install)
    install() {
        return procedure(templateContract.install).effect(function* ({ input }) {
            const clients = yield* ServiceClients
            return yield* clients
                .effectFor('project', templateContract)
                .install(input)
        })
    }

    @Implement(templateContract.listInstallations)
    listInstallations() {
        return procedure(templateContract.listInstallations).effect(
            function* ({ input }) {
                const clients = yield* ServiceClients
                return yield* clients
                    .effectFor('project', templateContract)
                    .listInstallations(input)
            }
        )
    }
}
