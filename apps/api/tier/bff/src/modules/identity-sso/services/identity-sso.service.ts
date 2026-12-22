import { Context, Effect } from 'effect'

import type {
    mfaPolicyUpdateBody,
    ssoProviderCreateBody,
    ssoProviderProbeBody,
    ssoProviderUpdateBody,
} from '@deployer/bff-contracts'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import type z from 'zod/v4'

type CreateProviderInput = z.input<typeof ssoProviderCreateBody>
type UpdateProviderInput = z.input<typeof ssoProviderUpdateBody>
type ProbeProviderInput = z.input<typeof ssoProviderProbeBody>
type UpdateMfaPolicyInput = z.input<typeof mfaPolicyUpdateBody>

/**
 * The SSO/SCIM administration screen.
 *
 * The identity service owns the policy: provider validation, sealed secrets, the runtime status and the SCIM token
 * digest. This service forwards the caller's credentials and lets a refusal arrive as the identity service's typed
 * error — re-checking a capability here would be a second policy.
 */
class IdentitySsoServiceImpl {
    list() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.providers.list()
        })
    }

    status() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.providers.status()
        })
    }

    reload() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.providers.reload({})
        })
    }

    create(body: CreateProviderInput) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.providers.create(body)
        })
    }

    update(id: string, body: UpdateProviderInput) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.providers.update({
                params: { id },
                body,
            })
        })
    }

    remove(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.sso.providers.remove({ params: { id } })
            return { deleted: true as const }
        })
    }

    probe(body: ProbeProviderInput) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.providers.probe(body)
        })
    }

    publicProviders() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.publicProviders()
        })
    }

    listDomains() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.domains.list()
        })
    }

    createDomainChallenge(domain: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.domains.createChallenge({
                domain,
            })
        })
    }

    verifyDomain(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.domains.verify({ id })
        })
    }

    removeDomain(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.sso.domains.remove({
                params: { id },
            })
            return { deleted: true as const }
        })
    }

    listScimTokens() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.scimTokens.list()
        })
    }

    createScimToken(name: string, organizationId?: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.scimTokens.create({
                name,
                ...(organizationId === undefined ? {} : { organizationId }),
            })
        })
    }

    revokeScimToken(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.sso.scimTokens.revoke({ params: { id } })
            return { revoked: true as const }
        })
    }

    listScimGroups(organizationId?: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.scimGroups.list({
                query: organizationId === undefined ? {} : { organizationId },
            })
        })
    }

    setScimGroupRole(id: string, role: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.sso.scimGroups.setRole({
                params: { id },
                body: { role },
            })
        })
    }

    getMfaPolicy() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.getMfaPolicy({})
        })
    }

    updateMfaPolicy(body: UpdateMfaPolicyInput) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.updateMfaPolicy(body)
        })
    }

    getOrganizationMfaPolicy(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.getOrganizationMfaPolicy({
                params: { organizationId },
            })
        })
    }

    updateOrganizationMfaPolicy(
        organizationId: string,
        body: UpdateMfaPolicyInput
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.updateOrganizationMfaPolicy({
                params: { organizationId },
                body,
            })
        })
    }

    clearOrganizationMfaPolicy(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            return yield* identity.effect.security.clearOrganizationMfaPolicy({
                params: { organizationId },
            })
        })
    }
}

export type IdentitySsoServiceShape = IdentitySsoServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class IdentitySsoService extends Context.Service<
    IdentitySsoService,
    IdentitySsoServiceShape
>()('bff/IdentitySsoService') {
    static readonly live = IdentitySsoServiceImpl
}
