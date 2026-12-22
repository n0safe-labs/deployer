import { Context, Effect } from 'effect'

import { CurrentActor, type Actor } from '@n0safe-labs/effect-core'

import type {
    OrganizationAssignableRole,
    OrganizationEffectiveAccessQuery,
    OrganizationInvitation,
    OrganizationInvitations,
    OrganizationMember,
    OrganizationMembers,
    OrganizationRoleBinding,
    OrganizationRoleBindingCreateBody,
    OrganizationRoleBindingListQuery,
    OrganizationRoleBindings,
    OrganizationServiceAccount,
    OrganizationServiceAccountCreateBody,
    OrganizationServiceAccountMintTokenBody,
    OrganizationServiceAccountRotateTokenBody,
    OrganizationServiceAccounts,
    OrganizationSummary,
} from '@deployer/bff-contracts/modules/organizations'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import {
    toEffectiveAccess,
    toInvitation,
    toInvitationPreview,
    toMember,
    toOrganization,
    toOrganizationContext,
    toRoleBinding,
    type OrganizationEffectiveAccessRow,
    type OrganizationInvitationPreviewRow,
    type OrganizationInvitationRow,
    type OrganizationListAnswer,
    type OrganizationMemberRow,
    type OrganizationRoleBindingRow,
    type OrganizationRow,
} from '../organizations.mapper'
import {
    toIssuedServiceAccountToken,
    toRotatedServiceAccountToken,
    toServiceAccount,
    type OrganizationServiceAccountRow,
    type OrganizationServiceAccountTokenRow,
} from '../service-accounts.mapper'

/** The identity list convention: the rows under `data`, as every identity list answers. */
interface OrganizationRows<T> {
    data: readonly T[]
}

/** What identity says about the caller: the session's role, or nothing for a system actor. */
function platformRoleOf(actor: Actor): string | null {
    return actor.kind === 'user' ? actor.role : null
}

function callerIdOf(actor: Actor): string {
    return actor.kind === 'user' ? actor.id : ''
}

/** An invitation create answers the row directly or wrapped; both are accepted at the seam. */
function invitationOf(
    answer:
        OrganizationInvitationRow | { invitation: OrganizationInvitationRow }
): OrganizationInvitationRow {
    return 'invitation' in answer ? answer.invitation : answer
}

/**
 * Organizations (tenancy): the switcher, the members screen and the invitation flow.
 *
 * ── WHY EVERY WRITE ONLY FORWARDS ───────────────────────────────────────────
 * The identity service owns the membership rules: who may invite, the last-owner guard, the
 * rank comparison behind a role change, the token's lifetime and the transfer ceremony. The
 * BFF composes the screen shape and computes DISPLAY capabilities; a refusal comes back as the
 * service's own typed error, never as a second policy implemented here.
 *
 * ── WHY CAPABILITIES READ THE CALLER, NOT THE INPUT ─────────────────────────
 * `CurrentActor` is provided by the auth middleware from the verified session, so "what may I
 * do" cannot be spoofed by a request body. A platform administrator gets every capability; an
 * organization role gets what its rank grants; an unknown role gets nothing.
 */
class OrganizationsServiceImpl {
    /** The shell's answer: the active organization, every membership and the caller's powers. */
    context() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const actor = yield* CurrentActor
            const answer: OrganizationListAnswer =
                yield* identity.effect.organization.list()
            // The claim is the session's own active tenant; only a `null` claim falls back
            // to the first membership, so a real switch is never overridden silently.
            return toOrganizationContext(answer, platformRoleOf(actor))
        })
    }

    list() {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const answer: OrganizationListAnswer =
                yield* identity.effect.organization.list()
            return {
                items: answer.data.map((row): OrganizationSummary =>
                    toOrganization(row)
                ),
            }
        })
    }

    create(input: { name: string; slug?: string | undefined }) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const created: OrganizationRow =
                yield* identity.effect.organization.create({
                    name: input.name,
                    ...(input.slug === undefined ? {} : { slug: input.slug }),
                })
            // The creator is the first member; a count identity did not answer is known here.
            return toOrganization(created, 1)
        })
    }

    switch(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.switchContext({
                params: { organizationId },
            })
            const actor = yield* CurrentActor
            const answer: OrganizationListAnswer =
                yield* identity.effect.organization.list()
            // The switch names the answer: identity must not have to re-derive it from "first".
            return toOrganizationContext(
                answer,
                platformRoleOf(actor),
                organizationId
            )
        })
    }

    update(
        organizationId: string,
        body: { name?: string | undefined; slug?: string | undefined }
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const updated: OrganizationRow =
                yield* identity.effect.organization.update({
                    params: { organizationId },
                    body: {
                        ...(body.name === undefined ? {} : { name: body.name }),
                        ...(body.slug === undefined ? {} : { slug: body.slug }),
                    },
                })
            return toOrganization(updated)
        })
    }

    remove(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.remove({
                params: { organizationId },
            })
            return { removed: true as const }
        })
    }

    // ── Members ─────────────────────────────────────────────────────────────

    members(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const actor = yield* CurrentActor
            const answer: OrganizationRows<OrganizationMemberRow> =
                yield* identity.effect.organization.members.list({
                    params: { organizationId },
                })
            const items: OrganizationMember[] = answer.data.map((row) =>
                toMember(row, callerIdOf(actor))
            )
            return { items, total: items.length } satisfies OrganizationMembers
        })
    }

    memberSetRole(
        organizationId: string,
        userId: string,
        role: OrganizationAssignableRole
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const actor = yield* CurrentActor
            const updated: OrganizationMemberRow =
                yield* identity.effect.organization.members.setRole({
                    params: { organizationId, userId },
                    body: { role },
                })
            return toMember(updated, callerIdOf(actor))
        })
    }

    memberRemove(organizationId: string, userId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.members.remove({
                params: { organizationId, userId },
            })
            return { removed: true as const }
        })
    }

    memberLeave(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.members.leave({
                params: { organizationId },
            })
            return { left: true as const }
        })
    }

    transferOwnership(organizationId: string, userId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.members.transferOwnership({
                params: { organizationId },
                body: { userId },
            })
            return { transferred: true as const }
        })
    }

    // ── Invitations ─────────────────────────────────────────────────────────

    invitations(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const answer: OrganizationRows<OrganizationInvitationRow> =
                yield* identity.effect.organization.invitations.list({
                    params: { organizationId },
                    query: {},
                })
            const items: OrganizationInvitation[] = answer.data.map((row) =>
                toInvitation(row)
            )
            return {
                items,
                total: items.length,
            } satisfies OrganizationInvitations
        })
    }

    invitationCreate(
        organizationId: string,
        body: { email: string; role: OrganizationAssignableRole }
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const created:
                | OrganizationInvitationRow
                | { invitation: OrganizationInvitationRow } =
                yield* identity.effect.organization.invitations.create({
                    params: { organizationId },
                    body: { email: body.email, role: body.role },
                })
            return toInvitation(invitationOf(created))
        })
    }

    invitationRevoke(organizationId: string, invitationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.invitations.revoke({
                params: { organizationId, invitationId },
            })
            return { revoked: true as const }
        })
    }

    invitationResend(organizationId: string, invitationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const issued: {
                invitation: OrganizationInvitationRow
                token: string
                emailDelivered: boolean
                emailReason: string | null
            } = yield* identity.effect.organization.invitations.resend({
                params: { organizationId, invitationId },
            })
            return {
                invitation: toInvitation(issued.invitation),
                token: issued.token,
                emailDelivered: issued.emailDelivered,
                emailReason: issued.emailReason,
            }
        })
    }

    /** PUBLIC: the token is the credential; the answer is only what the accept page greets with. */
    invitationPreview(token: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const preview: OrganizationInvitationPreviewRow =
                yield* identity.effect.organization.invitations.preview({
                    query: { token },
                })
            return toInvitationPreview(preview)
        })
    }

    invitationAccept(token: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const accepted: { organizationId?: string | null } =
                yield* identity.effect.organization.invitations.accept({
                    token,
                })
            return {
                accepted: true as const,
                organizationId: accepted.organizationId ?? null,
            }
        })
    }

    invitationDecline(token: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.invitations.decline({
                token,
            })
            return { declined: true as const }
        })
    }

    // ── Role bindings and effective access ──────────────────────────────────

    roleBindings(
        organizationId: string,
        query: OrganizationRoleBindingListQuery = {}
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const answer: OrganizationRows<OrganizationRoleBindingRow> =
                yield* identity.effect.organization.roleBindings.list({
                    params: { organizationId },
                    query: {
                        ...(query.subjectType === undefined
                            ? {}
                            : { subjectType: query.subjectType }),
                        ...(query.subjectId === undefined
                            ? {}
                            : { subjectId: query.subjectId }),
                        ...(query.scopeType === undefined
                            ? {}
                            : { scopeType: query.scopeType }),
                        ...(query.scopeId === undefined
                            ? {}
                            : { scopeId: query.scopeId }),
                    },
                })
            const items: OrganizationRoleBinding[] = answer.data.map((row) =>
                toRoleBinding(row)
            )
            return {
                items,
                total: items.length,
            } satisfies OrganizationRoleBindings
        })
    }

    roleBindingCreate(
        organizationId: string,
        body: OrganizationRoleBindingCreateBody
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const created: OrganizationRoleBindingRow =
                yield* identity.effect.organization.roleBindings.create({
                    params: { organizationId },
                    body: {
                        subjectType: body.subjectType,
                        subjectId: body.subjectId,
                        role: body.role,
                        scopeType: body.scopeType ?? 'organization',
                        ...(body.scopeId === undefined
                            ? {}
                            : { scopeId: body.scopeId }),
                    },
                })
            return toRoleBinding(created)
        })
    }

    roleBindingRemove(organizationId: string, bindingId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.roleBindings.remove({
                params: { organizationId, bindingId },
            })
            return { removed: true as const }
        })
    }

    effectiveAccess(
        organizationId: string,
        query: OrganizationEffectiveAccessQuery = {}
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const answer: OrganizationEffectiveAccessRow =
                yield* identity.effect.organization.roleBindings.effective({
                    params: { organizationId },
                    query: {
                        ...(query.subjectId === undefined
                            ? {}
                            : { subjectId: query.subjectId }),
                        ...(query.scopeType === undefined
                            ? {}
                            : { scopeType: query.scopeType }),
                        ...(query.scopeId === undefined
                            ? {}
                            : { scopeId: query.scopeId }),
                    },
                })
            return toEffectiveAccess(answer)
        })
    }

    // ── Service accounts ───────────────────────────────────────────────────

    serviceAccounts(organizationId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const answer: { data: readonly OrganizationServiceAccountRow[] } =
                yield* identity.effect.organization.serviceAccounts.list({
                    params: { organizationId },
                })
            const items: OrganizationServiceAccount[] =
                answer.data.map(toServiceAccount)
            return {
                items,
                total: items.length,
            } satisfies OrganizationServiceAccounts
        })
    }

    serviceAccountGet(organizationId: string, accountId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const account: OrganizationServiceAccountRow =
                yield* identity.effect.organization.serviceAccounts.get({
                    params: { organizationId, accountId },
                })
            return toServiceAccount(account)
        })
    }

    serviceAccountCreate(
        organizationId: string,
        body: OrganizationServiceAccountCreateBody
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const created: OrganizationServiceAccountRow =
                yield* identity.effect.organization.serviceAccounts.create({
                    params: { organizationId },
                    body: {
                        name: body.name,
                        role: body.role,
                        ...(body.description === undefined
                            ? {}
                            : { description: body.description }),
                        ...(body.expiresInDays === undefined
                            ? {}
                            : { expiresInDays: body.expiresInDays }),
                        ...(body.memberships === undefined
                            ? {}
                            : {
                                  memberships: body.memberships.map(
                                      (membership) => ({
                                          scopeType: membership.scopeType,
                                          scopeId: membership.scopeId,
                                          role: membership.role,
                                      })
                                  ),
                              }),
                    },
                })
            return toServiceAccount(created)
        })
    }

    serviceAccountRevoke(organizationId: string, accountId: string) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.serviceAccounts.revoke({
                params: { organizationId, accountId },
            })
            return { revoked: true as const }
        })
    }

    serviceAccountMintToken(
        organizationId: string,
        accountId: string,
        body: OrganizationServiceAccountMintTokenBody
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const issued: {
                token: string
                tokenId: string
                tokenPrefix: string
                tokenMetadata: OrganizationServiceAccountTokenRow
            } = yield* identity.effect.organization.serviceAccounts.mintToken({
                params: { organizationId, accountId },
                body: {
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.expiresInDays === undefined
                        ? {}
                        : { expiresInDays: body.expiresInDays }),
                },
            })
            return toIssuedServiceAccountToken(issued)
        })
    }

    serviceAccountRotateToken(
        organizationId: string,
        accountId: string,
        tokenId: string,
        body: OrganizationServiceAccountRotateTokenBody
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            const rotated: {
                token: string
                tokenId: string
                tokenPrefix: string
                tokenMetadata: OrganizationServiceAccountTokenRow
                rotated: OrganizationServiceAccountTokenRow
            } = yield* identity.effect.organization.serviceAccounts.rotateToken(
                {
                    params: { organizationId, accountId, tokenId },
                    body: {
                        ...(body.expiresInDays === undefined
                            ? {}
                            : { expiresInDays: body.expiresInDays }),
                        ...(body.overlapHours === undefined
                            ? {}
                            : { overlapHours: body.overlapHours }),
                    },
                }
            )
            return toRotatedServiceAccountToken(rotated)
        })
    }

    serviceAccountRevokeToken(
        organizationId: string,
        accountId: string,
        tokenId: string
    ) {
        return Effect.gen(function* () {
            const identity = yield* IdentityReadsPort
            yield* identity.effect.organization.serviceAccounts.revokeToken({
                params: { organizationId, accountId, tokenId },
            })
            return { revoked: true as const }
        })
    }
}

export type OrganizationsServiceShape = OrganizationsServiceImpl

/**
 * The tenancy reader. A procedure `yield*`s this instead of taking an instance in a constructor;
 * the identity client comes from the `@Global()` `ServiceClientModule`.
 */
export class OrganizationsService extends Context.Service<
    OrganizationsService,
    OrganizationsServiceShape
>()('bff/OrganizationsService') {
    static readonly live = OrganizationsServiceImpl
}
