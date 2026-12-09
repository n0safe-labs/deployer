import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { procedure } from '@deployer/nest-effect'

import { publicAccess, requireAuth } from '@/core/modules/auth/orpc/middlewares'

import { IdentitySsoService } from '../services/identity-sso.service'

const contract = bffContract.identitySso

/**
 * SSO/OIDC provider administration, SCIM tokens and the public sign-in picker (`SEC-080`, `SEC-081`).
 *
 * Every administration procedure is delegated: identity re-checks `settings:read` / `settings:manage`
 * on the leg it receives. The picker is public because it runs before a session exists.
 */
@Controller()
export class IdentitySsoController {
    @Implement(contract.providers.list)
    list() {
        return procedure(contract.providers.list)
            .use(requireAuth())
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.list()
            })
    }

    @Implement(contract.providers.create)
    create() {
        return procedure(contract.providers.create)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.create(input)
            })
    }

    @Implement(contract.providers.update)
    update() {
        return procedure(contract.providers.update)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(contract.providers.remove)
    remove() {
        return procedure(contract.providers.remove)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.remove(input.params.id)
            })
    }

    @Implement(contract.providers.probe)
    probe() {
        return procedure(contract.providers.probe)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.probe(input.discoveryUrl)
            })
    }

    @Implement(contract.publicProviders)
    publicProviders() {
        return procedure(contract.publicProviders)
            .use(publicAccess())
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.publicProviders()
            })
    }

    @Implement(contract.scimTokens.list)
    listScimTokens() {
        return procedure(contract.scimTokens.list)
            .use(requireAuth())
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.listScimTokens()
            })
    }

    @Implement(contract.scimTokens.create)
    createScimToken() {
        return procedure(contract.scimTokens.create)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.createScimToken(input.name)
            })
    }

    @Implement(contract.scimTokens.revoke)
    revokeScimToken() {
        return procedure(contract.scimTokens.revoke)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.revokeScimToken(input.params.id)
            })
    }

    @Implement(contract.securityPolicy.get)
    getMfaPolicy() {
        return procedure(contract.securityPolicy.get)
            .use(requireAuth())
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.getMfaPolicy()
            })
    }

    @Implement(contract.securityPolicy.update)
    updateMfaPolicy() {
        return procedure(contract.securityPolicy.update)
            .use(requireAuth())
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.updateMfaPolicy(input)
            })
    }
}
