import { Context, Effect } from 'effect'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import type { EmailOutboxService } from '@identity/modules/role/invitations/email/email-outbox.service'

import type { OrganizationRole } from '../organization.rules'

export type OrganizationInvitationEmailInput = {
    readonly invitationId: string
    readonly organizationName: string
    readonly email: string
    readonly role: OrganizationRole
    readonly invitedBy: string | null
    readonly expiresAt: Date
    readonly token: string
    /** Replace the outbox row for this invitation (resend rotates the link). */
    readonly refresh?: boolean
}

export type OrganizationInvitationEmailResult = {
    readonly outboxId: string | null
    readonly delivered: boolean
    readonly reason: string | null
}

export type OrganizationEmailServiceShape = {
    /**
     * Queue the organization invitation.
     *
     * The platform outbox is reusable, but the message names the ORGANIZATION as
     * well as the role, so it gets its own small adapter instead of widening the
     * platform-invitation method.
     */
    readonly queueOrganizationInvitation: (
        input: OrganizationInvitationEmailInput
    ) => Effect.Effect<OrganizationInvitationEmailResult, never, DatabasePort>
}

/**
 * Delivery stays best-effort: a transport failure must never roll back an
 * invitation the operator already created. The caller returns the token and the
 * reason so the copy-link flow always works.
 */
export class OrganizationEmailService extends Context.Service<
    OrganizationEmailService,
    OrganizationEmailServiceShape
>()('identity/OrganizationEmailService') {
    static readonly live = class OrganizationEmailServiceImpl implements OrganizationEmailServiceShape {
        private readonly outbox: EmailOutboxService['Service']

        constructor(outbox: EmailOutboxService['Service']) {
            this.outbox = outbox
        }

        queueOrganizationInvitation(
            input: Parameters<
                OrganizationEmailServiceShape['queueOrganizationInvitation']
            >[0]
        ): ReturnType<
            OrganizationEmailServiceShape['queueOrganizationInvitation']
        > {
            const outbox = this.outbox
            return Effect.gen(function* () {
                return yield* outbox
                    .queueInvitation({
                        invitationId: input.invitationId,
                        email: input.email,
                        role: `${input.role} of ${input.organizationName}`,
                        invitedBy: input.invitedBy,
                        expiresAt: input.expiresAt,
                        token: input.token,
                        ...(input.refresh === true ? { refresh: true } : {}),
                    })
                    .pipe(
                        Effect.catchCause(() =>
                            Effect.succeed({
                                outboxId: null,
                                delivered: false,
                                reason: 'the email outbox is unavailable; share the link instead',
                            })
                        )
                    )
            })
        }
    }
}
