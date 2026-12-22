import { Context, Effect } from 'effect'

import type {
    AccessApiKeys,
    AccessInvitationAccepted,
    AccessInvitationPreview,
    AccessInvitations,
} from '@deployer/bff-contracts'
import {
    API_KEY_MAX_EXPIRY_DAYS,
    INVITATION_TTL_HOURS,
} from '@deployer/identity-contracts'

import {
    IdentityReadsPort,
    ProjectReadsPort,
} from '@/clients/service-clients.clients.port'

import {
    optional,
    type Section,
} from '../../../../shared/screen-read/services/screen-read.service'
import {
    isGrantable,
    platformRoles,
    roleLabelOf,
    toIso,
    toApiKeyRow,
    toInvitationRow,
    toRoleOption,
    viewerOf,
} from '../../access.mapper'
import { readRoleCatalogue, unreadSources } from '../../access.reads'

/** Where a person who just created their account goes next: they sign in with it. */
export const INVITATION_ACCEPTED_REDIRECT = '/signin'

/**
 * Invitations and API keys: the credentials a person can be handed.
 *
 * ── WHY THE SECRET IS ONLY IN THE CREATE ANSWER ─────────────────────────────
 * The identity service stores a digest and can never answer with the token or the key again, and
 * these lists never carry one. The create procedures return it once; the screen shows it once.
 *
 * ── WHY THE ROLE PICKERS ARE COMPUTED HERE ──────────────────────────────────
 * Both an invitation and a key are capped by the caller's own rank. The list answers which roles
 * the caller may offer, so the form never shows a choice the server will refuse.
 */
class AccessCredentialsServiceImpl {
    invitations(viewerId: string, roleName: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const sections: Section[] = []

            const [ledger, roles] = yield* Effect.all(
                [
                    identity.effect.invitation.list({ query: {} }),
                    optional(sections, 'roles', readRoleCatalogue()),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const catalogue = roles ?? []
            const viewer = viewerOf(viewerId, roleName, roles)
            const answer: AccessInvitations = {
                items: ledger.data.map((invitation) =>
                    toInvitationRow(invitation, catalogue)
                ),
                ttlHours: INVITATION_TTL_HOURS,
                grantableRoles: platformRoles(catalogue)
                    .filter((role) => isGrantable(role, viewer.rank))
                    .map(toRoleOption),
                notChecked: unreadSources(sections),
            }
            return answer
        })
    }

    invite(email: string, role: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const issued = yield* identity.effect.invitation.create({
                email,
                role,
            })
            return {
                invitation: toInvitationRow(issued.invitation, []),
                token: issued.token,
                emailDelivered: issued.emailDelivered,
                emailReason: issued.emailReason,
            }
        })
    }

    revokeInvitation(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.invitation.revoke({ params: { id } })
            return { revoked: true as const }
        })
    }

    resendInvitation(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const issued = yield* identity.effect.invitation.resend({
                params: { id },
            })
            return {
                invitation: toInvitationRow(issued.invitation, []),
                token: issued.token,
                emailDelivered: issued.emailDelivered,
                emailReason: issued.emailReason,
            }
        })
    }

    /** Public: what the accept page shows for a token. No session, no catalogue read needs one. */
    previewInvitation(token: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const found = yield* identity.effect.invitation.preview({
                query: { token },
            })
            // The catalogue needs a session; without one the label falls back to the slug.
            const answer: AccessInvitationPreview = {
                email: found.email,
                role: found.role,
                roleLabel: roleLabelOf([], found.role) ?? found.role,
                invitedBy: found.invitedBy,
                expiresAt: toIso(found.expiresAt),
                state: found.state,
            }
            return answer
        })
    }

    /** Public: spend the token. Identity creates the account and refuses a spent or lapsed token. */
    acceptInvitation(token: string, name: string, password: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.invitation.accept({
                token,
                name,
                password,
            })
            const answer: AccessInvitationAccepted = {
                ok: true,
                redirectTo: INVITATION_ACCEPTED_REDIRECT,
            }
            return answer
        })
    }

    keys(viewerId: string, roleName: string | null) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const projects = yield* ProjectReadsPort
            const sections: Section[] = []

            const [ledger, roles] = yield* Effect.all(
                [
                    identity.effect.apiKey.list({}),
                    optional(sections, 'roles', readRoleCatalogue()),
                ] as const,
                { concurrency: 'unbounded' }
            )

            const catalogue = roles ?? []
            const viewer = viewerOf(viewerId, roleName, roles)
            const now = Date.now()

            // Resolve the scope labels the screen shows. A key's project/environment is a
            // stored id, and a name is only shown when the owning service answered with it;
            // an unreadable project read leaves `null` and names the source in `notChecked`.
            const projectIds = new Set<string>()
            const environmentProjectIds = new Set<string>()
            for (const key of ledger.data) {
                if (key.scope.type === 'project') {
                    projectIds.add(key.scope.projectId)
                } else if (key.scope.type === 'environment') {
                    projectIds.add(key.scope.projectId)
                    environmentProjectIds.add(key.scope.projectId)
                }
            }
            const projectPage =
                projectIds.size === 0
                    ? null
                    : yield* optional(
                          sections,
                          'projects',
                          projects.effect.project.list({
                              query: { limit: 100, offset: 0 },
                          })
                      )
            const visibleProjects = (projectPage?.data ?? []).filter(
                (project) => projectIds.has(project.id)
            )
            const projectNames = new Map(
                visibleProjects.map((project) => [project.id, project.name])
            )
            const environmentNames = new Map<string, string>()
            const environmentProjects = visibleProjects.filter((project) =>
                environmentProjectIds.has(project.id)
            )
            const environmentPages = yield* Effect.all(
                environmentProjects.map((project) =>
                    optional(
                        sections,
                        'environments',
                        projects.effect.project.listEnvironments({
                            params: { id: project.id },
                            query: {},
                        })
                    )
                ),
                { concurrency: 'unbounded' }
            )
            for (const page of environmentPages) {
                for (const environment of page?.environments ?? []) {
                    environmentNames.set(environment.id, environment.name)
                }
            }

            const answer: AccessApiKeys = {
                items: ledger.data.map((key) =>
                    toApiKeyRow(key, catalogue, now, {
                        projects: projectNames,
                        environments: environmentNames,
                    })
                ),
                grantableRoles: platformRoles(catalogue)
                    .filter((role) => isGrantable(role, viewer.rank))
                    .map(toRoleOption),
                maxExpiryDays: API_KEY_MAX_EXPIRY_DAYS,
                notChecked: unreadSources(sections),
            }
            return answer
        })
    }

    mintKey(
        name: string,
        role: string,
        expiresInDays: number,
        scope:
            | { type: 'platform' }
            | { type: 'project'; projectId: string }
            | { type: 'environment'; projectId: string; environmentId: string },
        ipAllowlist?: readonly string[]
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const minted = yield* identity.effect.apiKey.create({
                name,
                role,
                expiresInDays,
                scope,
                ...(ipAllowlist === undefined
                    ? {}
                    : { ipAllowlist: [...ipAllowlist] }),
            })
            return {
                apiKey: toApiKeyRow(minted.apiKey, [], Date.now()),
                key: minted.key,
            }
        })
    }

    renameKey(id: string, name: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const renamed = yield* identity.effect.apiKey.rename({
                params: { id },
                body: { name },
            })
            return toApiKeyRow(renamed, [], Date.now())
        })
    }

    /**
     * Mint a replacement and keep the old key authenticating until the overlap
     * ends. The identity service caps the old expiry; this read returns the new
     * key once, exactly like minting.
     */
    rotateKey(
        id: string,
        input: {
            expiresInDays?: number
            overlapHours?: number
            ipAllowlist?: readonly string[] | undefined
        }
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const rotated = yield* identity.effect.apiKey.rotate({
                params: { id },
                body: {
                    ...(input.expiresInDays === undefined
                        ? {}
                        : { expiresInDays: input.expiresInDays }),
                    ...(input.overlapHours === undefined
                        ? {}
                        : { overlapHours: input.overlapHours }),
                    ...(input.ipAllowlist === undefined
                        ? {}
                        : { ipAllowlist: [...input.ipAllowlist] }),
                },
            })
            return {
                apiKey: toApiKeyRow(rotated.apiKey, [], Date.now()),
                key: rotated.key,
            }
        })
    }

    revokeKey(id: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.apiKey.revoke({ params: { id } })
            return { revoked: true as const }
        })
    }
}

export type AccessCredentialsServiceShape = AccessCredentialsServiceImpl

/** A `Context.Service`, so a procedure `yield*`s it instead of taking it in a constructor. */
export class AccessCredentialsService extends Context.Service<
    AccessCredentialsService,
    AccessCredentialsServiceShape
>()('bff/AccessCredentialsService') {
    static readonly live = AccessCredentialsServiceImpl
}
