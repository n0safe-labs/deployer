import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, procedure } from '@deployer/nest-effect'

import { requireAuth } from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { RegistriesService } from '../services/registries.service'

const DELEGATED =
    'fleet decides who may read or change a registry credential; the BFF forwards the credentials'
const EMBEDDED_DELEGATED =
    'runtime decides who may inspect or change the embedded registry; the BFF forwards the caller credentials'

/**
 * Registry credentials for `/settings/registries`.
 *
 * Access is delegated. Fleet requires a registry read/write capability AND an operator platform
 * role on every procedure, and its answer is final; the BFF restates none of that, so a refusal
 * reaches the person unchanged.
 */
@Controller()
export class RegistriesController {
    @Implement(bffContract.registries.list)
    list() {
        return procedure(bffContract.registries.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* () {
                const registries = yield* RegistriesService
                return yield* registries.list()
            })
    }

    @Implement(bffContract.registries.create)
    create() {
        return procedure(bffContract.registries.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.create(input)
            })
    }

    @Implement(bffContract.registries.update)
    update() {
        return procedure(bffContract.registries.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.update(
                    input.params.id,
                    input.body ?? {}
                )
            })
    }

    @Implement(bffContract.registries.remove)
    remove() {
        return procedure(bffContract.registries.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.remove(input.params.id)
            })
    }

    @Implement(bffContract.registries.dependants)
    dependants() {
        return procedure(bffContract.registries.dependants)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.dependants(input.params.id)
            })
    }

    @Implement(bffContract.registries.check)
    check() {
        return procedure(bffContract.registries.check)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.check(input.params.id)
            })
    }

    @Implement(bffContract.registries.embeddedStatus)
    embeddedStatus() {
        return procedure(bffContract.registries.embeddedStatus)
            .use(requireAuth())
            .use(accessDelegated(EMBEDDED_DELEGATED))
            .effect(function* () {
                const registries = yield* RegistriesService
                return yield* registries.embeddedStatus()
            })
    }

    @Implement(bffContract.registries.embeddedEnable)
    embeddedEnable() {
        return procedure(bffContract.registries.embeddedEnable)
            .use(requireAuth())
            .use(accessDelegated(EMBEDDED_DELEGATED))
            .effect(function* () {
                const registries = yield* RegistriesService
                return yield* registries.embeddedEnable()
            })
    }

    @Implement(bffContract.registries.embeddedDisable)
    embeddedDisable() {
        return procedure(bffContract.registries.embeddedDisable)
            .use(requireAuth())
            .use(accessDelegated(EMBEDDED_DELEGATED))
            .effect(function* () {
                const registries = yield* RegistriesService
                return yield* registries.embeddedDisable()
            })
    }

    @Implement(bffContract.registries.embeddedRotate)
    embeddedRotate() {
        return procedure(bffContract.registries.embeddedRotate)
            .use(requireAuth())
            .use(accessDelegated(EMBEDDED_DELEGATED))
            .effect(function* () {
                const registries = yield* RegistriesService
                return yield* registries.embeddedRotate()
            })
    }

    @Implement(bffContract.registries.embeddedTest)
    embeddedTest() {
        return procedure(bffContract.registries.embeddedTest)
            .use(requireAuth())
            .use(accessDelegated(EMBEDDED_DELEGATED))
            .effect(function* () {
                const registries = yield* RegistriesService
                return yield* registries.embeddedTest()
            })
    }

    @Implement(bffContract.registries.repositories)
    repositories() {
        return procedure(bffContract.registries.repositories)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.repositories(input.query.id, {
                    q: input.query.q,
                    cursor: input.query.cursor,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(bffContract.registries.tags)
    tags() {
        return procedure(bffContract.registries.tags)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.tags(input.query.id, {
                    repository: input.query.repository,
                    cursor: input.query.cursor,
                    limit: input.query.limit,
                })
            })
    }

    @Implement(bffContract.registries.manifest)
    manifest() {
        return procedure(bffContract.registries.manifest)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED))
            .effect(function* ({ input }) {
                const registries = yield* RegistriesService
                return yield* registries.manifest(input.query.id, {
                    repository: input.query.repository,
                    reference: input.query.reference,
                })
            })
    }
}
