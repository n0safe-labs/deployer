import { Controller } from '@nestjs/common'
import { Implement } from '@orpc/nest'

import { ssoContract } from '@deployer/identity-contracts'
import {
    accessDelegated,
    accessPublic,
    accessRequired,
    procedure,
} from '@deployer/nest-effect'
import {
    publicAccess,
    requireAuth,
} from '@deployer/shared/core/modules/auth/orpc/middlewares/middlewares'

import { ScimTokenService } from '@identity/modules/scim/scim-token.service'
import { ScimService } from '@identity/modules/scim/scim.service'

import { Settings } from '../access/sso.resource'
import { SsoService } from '../sso.service'

/**
 * The SSO/OIDC/SAML provider catalogue, domain ownership proofs, runtime status and SCIM token administration
 * (`SEC-080`, `SEC-081`).
 *
 * Every write is checked against `settings:manage` in the service (the platform-settings capability), not restated here:
 * one policy, one place. Reads need `settings:read`. The public provider read is deliberately separate so the sign-in
 * screen — which has no session yet — can render the right buttons without ever seeing a client id or endpoint.
 */
@Controller()
export class SsoController {
    @Implement(ssoContract.providers.list)
    list() {
        return procedure(ssoContract.providers.list)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the identity service checks settings:read; this read has no input to scope'
                )
            )
            .effect(function* () {
                const sso = yield* SsoService
                return yield* sso.list()
            })
    }

    @Implement(ssoContract.providers.status)
    status() {
        return procedure(ssoContract.providers.status)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the identity service checks settings:read; this read has no input to scope'
                )
            )
            .effect(function* () {
                const sso = yield* SsoService
                return yield* sso.status()
            })
    }

    @Implement(ssoContract.providers.reload)
    reload() {
        return procedure(ssoContract.providers.reload)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the identity service checks settings:manage; this mutation has no input to scope'
                )
            )
            .effect(function* () {
                const sso = yield* SsoService
                return yield* sso.reload()
            })
    }

    @Implement(ssoContract.providers.create)
    create() {
        return procedure(ssoContract.providers.create)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                return yield* sso.create(input)
            })
    }

    @Implement(ssoContract.providers.update)
    update() {
        return procedure(ssoContract.providers.update)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                return yield* sso.update(input.params.id, input.body ?? {})
            })
    }

    @Implement(ssoContract.providers.remove)
    remove() {
        return procedure(ssoContract.providers.remove)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                yield* sso.remove(input.params.id)
                return { deleted: true as const }
            })
    }

    @Implement(ssoContract.providers.probe)
    probe() {
        return procedure(ssoContract.providers.probe)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                return yield* sso.probe(input)
            })
    }

    @Implement(ssoContract.domains.list)
    listDomains() {
        return procedure(ssoContract.domains.list)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the identity service checks settings:read; this read has no input to scope'
                )
            )
            .effect(function* () {
                const sso = yield* SsoService
                const items = yield* sso.listDomains()
                return { items }
            })
    }

    @Implement(ssoContract.domains.createChallenge)
    createDomainChallenge() {
        return procedure(ssoContract.domains.createChallenge)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                return yield* sso.createDomainChallenge(input.domain)
            })
    }

    @Implement(ssoContract.domains.verify)
    verifyDomain() {
        return procedure(ssoContract.domains.verify)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                return yield* sso.verifyDomain(input.id)
            })
    }

    @Implement(ssoContract.domains.remove)
    removeDomain() {
        return procedure(ssoContract.domains.remove)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const sso = yield* SsoService
                yield* sso.removeDomain(input.params.id)
                return { deleted: true as const }
            })
    }

    @Implement(ssoContract.publicProviders)
    publicProviders() {
        return procedure(ssoContract.publicProviders)
            .use(
                accessPublic(
                    'the sign-in screen renders provider buttons before a session exists; the answer never includes a client id, endpoint or secret'
                )
            )
            .use(publicAccess())
            .effect(function* () {
                const sso = yield* SsoService
                const items = yield* sso.publicProviders()
                return {
                    items: items.map((provider) => ({
                        providerId: provider.providerId,
                        name: provider.name,
                        kind: provider.kind,
                        emailDomains: [...provider.emailDomains],
                    })),
                }
            })
    }

    @Implement(ssoContract.scimTokens.list)
    scimTokens() {
        return procedure(ssoContract.scimTokens.list)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the identity service checks settings:read; this read has no input to scope'
                )
            )
            .effect(function* () {
                const tokens = yield* ScimTokenService
                return { items: yield* tokens.list() }
            })
    }

    @Implement(ssoContract.scimTokens.create)
    createScimToken() {
        return procedure(ssoContract.scimTokens.create)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const tokens = yield* ScimTokenService
                return yield* tokens.create(input.name, input.organizationId)
            })
    }

    @Implement(ssoContract.scimTokens.revoke)
    revokeScimToken() {
        return procedure(ssoContract.scimTokens.revoke)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const tokens = yield* ScimTokenService
                yield* tokens.revoke(input.params.id)
                return { revoked: true as const }
            })
    }

    @Implement(ssoContract.scimGroups.list)
    scimGroups() {
        return procedure(ssoContract.scimGroups.list)
            .use(requireAuth())
            .use(
                accessDelegated(
                    'the identity service checks settings:read; this read has no input to scope'
                )
            )
            .effect(function* ({ input }) {
                const scim = yield* ScimService
                const items = yield* scim.listGroupsForAdmin(input.query ?? {})
                return { items }
            })
    }

    @Implement(ssoContract.scimGroups.setRole)
    setScimGroupRole() {
        return procedure(ssoContract.scimGroups.setRole)
            .use(requireAuth())
            .use(accessRequired(Settings.can('manage')))
            .effect(function* ({ input }) {
                const scim = yield* ScimService
                return yield* scim.setGroupRole(
                    input.params.id,
                    input.body.role
                )
            })
    }
}
