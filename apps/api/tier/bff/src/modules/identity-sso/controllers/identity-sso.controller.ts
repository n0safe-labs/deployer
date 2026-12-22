import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { bffContract } from '@deployer/bff-contracts'
import { accessDelegated, accessPublic, procedure } from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { IdentitySsoService } from '../services/identity-sso.service'

const contract = bffContract.identitySso

/**
 * Identity re-checks the permission on the leg it receives (`identity/modules/sso`);
 * the BFF only forwards the caller's credentials, so the decision belongs there.
 */
const DELEGATED_READ =
    'identity checks settings:read on the delegated leg; the BFF forwards the caller credentials'

/** Writes are platform configuration: identity re-checks `settings:manage` on its leg. */
const DELEGATED_WRITE =
    'identity checks settings:manage on the delegated leg; the BFF forwards the caller credentials'

/** The sign-in page runs before a session exists, and identity exposes no secret here. */
const PUBLIC_PICKER =
    'the sign-in picker runs before a session exists; identity returns only enabled providers'

/**
 * SSO/OIDC/SAML provider administration, domain ownership proofs, runtime status, SCIM tokens and the public sign-in
 * picker (`SEC-080`, `SEC-081`).
 *
 * Every administration procedure is delegated: identity re-checks `settings:read` / `settings:manage`
 * on the leg it receives. The picker is public because it runs before a session exists, and identity
 * returns only the enabled providers' public metadata.
 */
@Controller()
export class IdentitySsoController {
    @Implement(contract.providers.list)
    list() {
        return procedure(contract.providers.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.list()
            })
    }

    @Implement(contract.providers.status)
    status() {
        return procedure(contract.providers.status)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.status()
            })
    }

    @Implement(contract.providers.reload)
    reload() {
        return procedure(contract.providers.reload)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.reload()
            })
    }

    @Implement(contract.providers.create)
    create() {
        return procedure(contract.providers.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.create(input)
            })
    }

    @Implement(contract.providers.update)
    update() {
        return procedure(contract.providers.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(contract.providers.remove)
    remove() {
        return procedure(contract.providers.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.remove(input.params.id)
            })
    }

    @Implement(contract.providers.probe)
    probe() {
        return procedure(contract.providers.probe)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.probe(input)
            })
    }

    @Implement(contract.domains.list)
    listDomains() {
        return procedure(contract.domains.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.listDomains()
            })
    }

    @Implement(contract.domains.createChallenge)
    createDomainChallenge() {
        return procedure(contract.domains.createChallenge)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.createDomainChallenge(input.domain)
            })
    }

    @Implement(contract.domains.verify)
    verifyDomain() {
        return procedure(contract.domains.verify)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.verifyDomain(input.id)
            })
    }

    @Implement(contract.domains.remove)
    removeDomain() {
        return procedure(contract.domains.remove)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.removeDomain(input.params.id)
            })
    }

    @Implement(contract.publicProviders)
    publicProviders() {
        return procedure(contract.publicProviders)
            .use(publicAccess())
            .use(accessPublic(PUBLIC_PICKER))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.publicProviders()
            })
    }

    @Implement(contract.scimTokens.list)
    listScimTokens() {
        return procedure(contract.scimTokens.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.listScimTokens()
            })
    }

    @Implement(contract.scimTokens.create)
    createScimToken() {
        return procedure(contract.scimTokens.create)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.createScimToken(
                    input.name,
                    input.organizationId
                )
            })
    }

    @Implement(contract.scimTokens.revoke)
    revokeScimToken() {
        return procedure(contract.scimTokens.revoke)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.revokeScimToken(input.params.id)
            })
    }

    @Implement(contract.scimGroups.list)
    listScimGroups() {
        return procedure(contract.scimGroups.list)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.listScimGroups(input.query?.organizationId)
            })
    }

    @Implement(contract.scimGroups.setRole)
    setScimGroupRole() {
        return procedure(contract.scimGroups.setRole)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.setScimGroupRole(
                    input.params.id,
                    input.body.role
                )
            })
    }

    @Implement(contract.securityPolicy.get)
    getMfaPolicy() {
        return procedure(contract.securityPolicy.get)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* () {
                const sso = yield* IdentitySsoService
                return yield* sso.getMfaPolicy()
            })
    }

    @Implement(contract.securityPolicy.update)
    updateMfaPolicy() {
        return procedure(contract.securityPolicy.update)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.updateMfaPolicy(input)
            })
    }

    @Implement(contract.securityPolicy.getOrganization)
    getOrganizationMfaPolicy() {
        return procedure(contract.securityPolicy.getOrganization)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_READ))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.getOrganizationMfaPolicy(
                    input.params.organizationId
                )
            })
    }

    @Implement(contract.securityPolicy.updateOrganization)
    updateOrganizationMfaPolicy() {
        return procedure(contract.securityPolicy.updateOrganization)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.updateOrganizationMfaPolicy(
                    input.params.organizationId,
                    input.body
                )
            })
    }

    @Implement(contract.securityPolicy.clearOrganization)
    clearOrganizationMfaPolicy() {
        return procedure(contract.securityPolicy.clearOrganization)
            .use(requireAuth())
            .use(accessDelegated(DELEGATED_WRITE))
            .effect(function* ({ input }) {
                const sso = yield* IdentitySsoService
                return yield* sso.clearOrganizationMfaPolicy(
                    input.params.organizationId
                )
            })
    }
}
