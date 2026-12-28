import { Context, Effect } from 'effect'

import { refuseRoleGrant } from '@deployer/auth/authz'
import type {
    WorkloadExchangeInput,
    WorkloadExchangeResult,
    WorkloadIdentities,
    WorkloadIdentity,
    WorkloadIdentityCreateInput,
    WorkloadIdentityPatchInput,
} from '@deployer/bff-contracts/modules/workload-identity'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { ServiceClients } from '@deployer/shared/server'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import type { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { decodeJwt, verifyRs256Jwt } from '../jwt'
import {
    WorkloadExchangeError,
    WorkloadIdentityNotFoundError,
    WorkloadRoleCeilingError,
    type WorkloadExchangeRefusalKind,
} from '../workload-identity.errors'
import {
    WorkloadDiscoveryPort,
    WorkloadIdentityStorePort,
    WorkloadMintPort,
    type WorkloadIdentityPatch,
    type WorkloadIdentityRecord,
} from '../workload-identity.port'

/**
 * Workload identities: registration (admin) and OIDC exchange (public).
 *
 * ── THE EXCHANGE ORDER ───────────────────────────────────────────────────────
 * 1. Peek (unverified) only to name the candidate row by its triple — or by an
 *    explicit `identityId`, which the token must then match claim for claim.
 * 2. Row state first: revoked, disabled and expired registrations refuse
 *    before any network call, with distinct kinds.
 * 3. Discover + JWKS, then verify the RS256 signature and every registered
 *    claim (`iss`, `aud`, `sub`, `exp`, `nbf`) against the ROW — the row, not
 *    the token, is the authority on issuer/audience.
 * 4. Scope: anything requested beyond the row's project/environment/
 *    `allowed_scopes` refuses.
 * 5. Mint through the identity api-key path at `min(max_ttl_seconds, 3600)`
 *    (and never past the registration's own expiry), then stamp
 *    `last_exchanged_at`.
 *
 * The ceiling rule for registration is the platform hierarchy's
 * `refuseRoleGrant` — the same function the user/role rules use — so a
 * workload identity can never grant what its registrar could not grant a user.
 */

const EXCHANGE_TTL_CAP_SECONDS = 3600

const toView = (row: WorkloadIdentityRecord): WorkloadIdentity => ({
    id: row.id,
    organizationId: row.organizationId,
    issuer: row.issuer,
    subject: row.subject,
    audience: row.audience,
    name: row.name,
    projectId: row.projectId,
    environmentId: row.environmentId,
    serviceId: row.serviceId,
    grantedRole: row.grantedRole,
    allowedScopes: [...row.allowedScopes],
    maxTtlSeconds: row.maxTtlSeconds ?? EXCHANGE_TTL_CAP_SECONDS,
    status: row.status,
    lastExchangedAt: row.lastExchangedAt?.toISOString() ?? null,
    expiresAt: row.expiresAt?.toISOString() ?? null,
    revokedAt: row.revokedAt?.toISOString() ?? null,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
})

const refuse = (kind: WorkloadExchangeRefusalKind) =>
    new WorkloadExchangeError({ refusalKind: kind })

export type WorkloadIdentityServiceShape = {
    readonly list: () => Effect.Effect<
        WorkloadIdentities,
        unknown,
        WorkloadIdentityStorePort | ServiceClients | PlatformSecret
    >
    readonly create: (
        input: WorkloadIdentityCreateInput,
        actor: { readonly userId: string; readonly role: string | null }
    ) => Effect.Effect<
        WorkloadIdentity,
        unknown,
        WorkloadIdentityStorePort | ServiceClients | PlatformSecret
    >
    readonly update: (
        id: string,
        input: WorkloadIdentityPatchInput,
        actor: { readonly userId: string; readonly role: string | null }
    ) => Effect.Effect<
        WorkloadIdentity,
        unknown,
        WorkloadIdentityStorePort | ServiceClients | PlatformSecret
    >
    readonly revoke: (
        id: string
    ) => Effect.Effect<
        WorkloadIdentity,
        unknown,
        WorkloadIdentityStorePort | ServiceClients | PlatformSecret
    >
    readonly exchange: (
        input: WorkloadExchangeInput
    ) => Effect.Effect<
        WorkloadExchangeResult,
        unknown,
        | WorkloadIdentityStorePort
        | WorkloadDiscoveryPort
        | WorkloadMintPort
        | IdentityReadsPort
        | ServiceClients | PlatformSecret
    >
}

class WorkloadIdentityServiceImpl implements WorkloadIdentityServiceShape {
    list(): ReturnType<WorkloadIdentityServiceShape['list']> {
        return Effect.gen(function* () {
            const store = yield* WorkloadIdentityStorePort
            const rows = yield* store.list(currentOrganizationId())
            return { items: rows.map(toView) }
        })
    }

    create(
        input: WorkloadIdentityCreateInput,
        actor: { readonly userId: string; readonly role: string | null }
    ): ReturnType<WorkloadIdentityServiceShape['create']> {
        return Effect.gen(function* () {
            const refusal = refuseRoleGrant({
                actorRole: actor.role,
                grantedRole: input.grantedRole,
            })
            if (refusal !== null) {
                return yield* new WorkloadRoleCeilingError({
                    grantedRole: input.grantedRole,
                    actorRole: actor.role,
                })
            }
            const store = yield* WorkloadIdentityStorePort
            const row = yield* store.create({
                organizationId: currentOrganizationId(),
                issuer: input.issuer.trim(),
                subject: input.subject.trim(),
                audience: input.audience.trim(),
                name: input.name.trim(),
                projectId: input.projectId,
                environmentId: input.environmentId,
                serviceId: input.serviceId,
                grantedRole: input.grantedRole,
                allowedScopes: input.allowedScopes,
                maxTtlSeconds: input.maxTtlSeconds,
                expiresAt:
                    input.expiresAt === null ? null : new Date(input.expiresAt),
                createdBy: actor.userId,
            })
            return toView(row)
        })
    }

    update(
        id: string,
        input: WorkloadIdentityPatchInput,
        actor: { readonly userId: string; readonly role: string | null }
    ): ReturnType<WorkloadIdentityServiceShape['update']> {
        return Effect.gen(function* () {
            const store = yield* WorkloadIdentityStorePort
            const current = yield* store.findById(id)
            if (current?.organizationId !== currentOrganizationId()) {
                return yield* new WorkloadIdentityNotFoundError({
                    identityId: id,
                })
            }
            if (input.grantedRole !== undefined) {
                const refusal = refuseRoleGrant({
                    actorRole: actor.role,
                    grantedRole: input.grantedRole,
                })
                if (refusal !== null) {
                    return yield* new WorkloadRoleCeilingError({
                        grantedRole: input.grantedRole,
                        actorRole: actor.role,
                    })
                }
            }
            const patch: WorkloadIdentityPatch = {
                ...(input.name === undefined
                    ? {}
                    : { name: input.name.trim() }),
                ...(input.issuer === undefined
                    ? {}
                    : { issuer: input.issuer.trim() }),
                ...(input.subject === undefined
                    ? {}
                    : { subject: input.subject.trim() }),
                ...(input.audience === undefined
                    ? {}
                    : { audience: input.audience.trim() }),
                ...(input.projectId === undefined
                    ? {}
                    : { projectId: input.projectId }),
                ...(input.environmentId === undefined
                    ? {}
                    : { environmentId: input.environmentId }),
                ...(input.serviceId === undefined
                    ? {}
                    : { serviceId: input.serviceId }),
                ...(input.grantedRole === undefined
                    ? {}
                    : { grantedRole: input.grantedRole }),
                ...(input.allowedScopes === undefined
                    ? {}
                    : { allowedScopes: input.allowedScopes }),
                ...(input.maxTtlSeconds === undefined
                    ? {}
                    : { maxTtlSeconds: input.maxTtlSeconds }),
                ...(input.status === undefined ? {} : { status: input.status }),
                ...(input.expiresAt === undefined
                    ? {}
                    : {
                          expiresAt:
                              input.expiresAt === null
                                  ? null
                                  : new Date(input.expiresAt),
                      }),
            }
            const row = yield* store.update(id, currentOrganizationId(), patch)
            if (row === null) {
                return yield* new WorkloadIdentityNotFoundError({
                    identityId: id,
                })
            }
            return toView(row)
        })
    }

    revoke(id: string): ReturnType<WorkloadIdentityServiceShape['revoke']> {
        return Effect.gen(function* () {
            const store = yield* WorkloadIdentityStorePort
            const row = yield* store.update(id, currentOrganizationId(), {
                status: 'revoked',
                revokedAt: new Date(),
            })
            if (row === null) {
                return yield* new WorkloadIdentityNotFoundError({
                    identityId: id,
                })
            }
            return toView(row)
        })
    }

    exchange(
        input: WorkloadExchangeInput
    ): ReturnType<WorkloadIdentityServiceShape['exchange']> {
        return Effect.gen(function* () {
            const decoded = decodeJwt(input.token.trim())
            if (decoded === null) {
                return yield* refuse('malformed_token')
            }
            const { claims } = decoded
            const issuer =
                typeof claims.iss === 'string' ? claims.iss : undefined
            const subject =
                typeof claims.sub === 'string' ? claims.sub : undefined
            if (issuer === undefined || subject === undefined) {
                return yield* refuse('malformed_token')
            }
            if (input.issuer !== undefined && input.issuer !== issuer) {
                return yield* refuse('unknown_issuer')
            }

            const store = yield* WorkloadIdentityStorePort

            // Locate the registration. An explicit id must match the token's
            // triple claim for claim; otherwise (issuer, subject) narrows and
            // the audience selects.
            let row: WorkloadIdentityRecord | null
            if (input.identityId !== undefined) {
                row = yield* store.findById(input.identityId)
                if (row === null) {
                    return yield* refuse('unknown_subject')
                }
                if (row.issuer !== issuer || row.subject !== subject) {
                    return yield* refuse('unknown_subject')
                }
            } else {
                const candidates = yield* store.findByIssuerSubject(
                    issuer,
                    subject
                )
                if (candidates.length === 0) {
                    const issuerKnown = yield* store.anyByIssuer(issuer)
                    return yield* refuse(
                        issuerKnown ? 'unknown_subject' : 'unknown_issuer'
                    )
                }
                const audClaim: unknown = claims.aud
                const wantedAudience: string | undefined =
                    input.audience ??
                    (typeof audClaim === 'string'
                        ? audClaim
                        : Array.isArray(audClaim) &&
                            typeof audClaim[0] === 'string'
                          ? audClaim[0]
                          : undefined)
                row =
                    candidates.find(
                        (candidate) => candidate.audience === wantedAudience
                    ) ??
                    candidates.find(
                        (candidate) =>
                            Array.isArray(claims.aud) &&
                            claims.aud.includes(candidate.audience)
                    ) ??
                    null
                if (row === null) {
                    return yield* refuse('wrong_audience')
                }
            }
            const now = new Date()
            if (row.status === 'revoked') {
                return yield* refuse('identity_revoked')
            }
            if (row.status === 'disabled') {
                return yield* refuse('identity_disabled')
            }
            if (
                row.expiresAt !== null &&
                row.expiresAt.getTime() <= now.getTime()
            ) {
                return yield* refuse('identity_expired')
            }

            const discovery = yield* WorkloadDiscoveryPort
            const discovered = yield* discovery
                .discover(row.issuer)
                .pipe(Effect.catch(() => Effect.succeed(null)))
            if (discovered === null) {
                return yield* refuse('discovery_failed')
            }
            const verified = verifyRs256Jwt(input.token.trim(), {
                jwks: discovered.jwks,
                issuer: row.issuer,
                audiences: [row.audience],
                nowSeconds: Math.floor(now.getTime() / 1000),
            })
            if (!verified.ok) {
                const kind: WorkloadExchangeRefusalKind =
                    verified.kind === 'wrong_issuer'
                        ? 'unknown_issuer'
                        : verified.kind === 'missing_claim' ||
                            verified.kind === 'malformed'
                          ? 'malformed_token'
                          : verified.kind
                return yield* refuse(kind)
            }

            // Scope: nothing beyond what the row granted.
            const allowed = new Set(row.allowedScopes)
            const wildcard = allowed.has('*')
            const effectiveProjectId = input.projectId ?? row.projectId
            const effectiveEnvironmentId =
                input.environmentId ?? row.environmentId
            if (input.projectId !== undefined) {
                const withinRow =
                    row.projectId === input.projectId ||
                    wildcard ||
                    allowed.has(`project:${input.projectId}`)
                if (!withinRow) return yield* refuse('scope_beyond_grant')
            }
            if (input.environmentId !== undefined) {
                const withinRow =
                    row.environmentId === input.environmentId ||
                    wildcard ||
                    allowed.has(`environment:${input.environmentId}`)
                if (!withinRow) return yield* refuse('scope_beyond_grant')
            }
            for (const scope of input.scopes ?? []) {
                if (!wildcard && !allowed.has(scope)) {
                    return yield* refuse('scope_beyond_grant')
                }
            }

            const responseCap = EXCHANGE_TTL_CAP_SECONDS
            let ttlSeconds = Math.min(
                row.maxTtlSeconds ?? responseCap,
                responseCap
            )
            if (row.expiresAt !== null) {
                const untilExpiry = Math.floor(
                    (row.expiresAt.getTime() - now.getTime()) / 1000
                )
                ttlSeconds = Math.min(ttlSeconds, Math.max(0, untilExpiry))
            }
            if (ttlSeconds <= 0) {
                return yield* refuse('identity_expired')
            }

            const scope =
                effectiveEnvironmentId !== null && effectiveProjectId !== null
                    ? {
                          type: 'environment' as const,
                          projectId: effectiveProjectId,
                          environmentId: effectiveEnvironmentId,
                      }
                    : effectiveProjectId !== null
                      ? {
                            type: 'project' as const,
                            projectId: effectiveProjectId,
                        }
                      : { type: 'platform' as const }

            const mint = yield* WorkloadMintPort
            const minted = yield* mint.mint({
                name: `workload:${row.name || row.subject}`.slice(0, 80),
                role: row.grantedRole,
                scope,
                ttlSeconds,
            })
            yield* store.touchExchange(row.id, now)

            const result: WorkloadExchangeResult = {
                key: minted.key,
                apiKeyId: minted.apiKeyId,
                role: minted.role,
                expiresAt: new Date(
                    now.getTime() + ttlSeconds * 1000
                ).toISOString(),
                ttlSeconds,
            }
            return result
        })
    }
}

export class WorkloadIdentityService extends Context.Service<
    WorkloadIdentityService,
    WorkloadIdentityServiceShape
>()('bff/WorkloadIdentityService') {
    static readonly live = WorkloadIdentityServiceImpl
}
