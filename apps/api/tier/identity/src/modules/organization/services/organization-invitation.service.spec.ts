import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Ambient,
} from '@n0safe-labs/effect-core'

import type {
    OrganizationInvitationStatus,
    OrganizationRole,
} from '@deployer/identity-contracts'
import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'
import {
    AttemptThrottle,
    type AttemptThrottleInput,
    type AttemptThrottleResult,
} from '@identity/modules/role/invitations/identity-attempt-throttle.service'

import {
    OrganizationConflict,
    OrganizationForbidden,
    OrganizationInvitationInvalid,
    OrganizationInvitationNotFound,
    OrganizationInvitationRateLimited,
} from '../organization.errors'
import {
    OrganizationInvitationRepository,
    type AcceptOutcome,
    deriveInvitationStatus,
    type OrganizationInvitationPreviewRow,
    type OrganizationInvitationRow,
} from '../repositories/organization-invitation.repository'
import {
    OrganizationRepository,
    type OrganizationRecord,
    type UserAccount,
} from '../repositories/organization.repository'

import { OrganizationEmailService } from './organization-email.service'
import {
    hashOrganizationInvitationToken,
    mintOrganizationInvitationToken,
    ORGANIZATION_INVITATION_TTL_MS,
    OrganizationInvitationService,
} from './organization-invitation.service'

type StoredInvitation = {
    id: string
    organizationId: string
    email: string
    role: OrganizationRole
    status: OrganizationInvitationStatus
    tokenHash: string
    inviterId: string
    expiresAt: Date
    acceptedAt: Date | null
    declinedAt: Date | null
    revokedAt: Date | null
    createdAt: Date
}

const now = new Date()

const organization = (
    overrides: Partial<OrganizationRecord> = {}
): OrganizationRecord => ({
    id: 'org-1',
    name: 'Acme',
    slug: 'acme',
    logo: null,
    createdBy: 'u-owner',
    isDefault: false,
    createdAt: now,
    updatedAt: now,
    ...overrides,
})

const seedUsers = (): Map<string, UserAccount> =>
    new Map([
        [
            'u-owner',
            { id: 'u-owner', email: 'owner@example.com', name: 'Owner' },
        ],
        [
            'u-admin',
            { id: 'u-admin', email: 'admin@example.com', name: 'Admin' },
        ],
        [
            'u-member',
            { id: 'u-member', email: 'member@example.com', name: 'Member' },
        ],
        [
            'u-invitee',
            { id: 'u-invitee', email: 'invitee@example.com', name: 'Invitee' },
        ],
        [
            'u-other',
            { id: 'u-other', email: 'other@example.com', name: 'Other' },
        ],
    ])

const seedMemberships = (): Map<string, OrganizationRole> =>
    new Map([
        ['org-1:u-owner', 'owner'],
        ['org-1:u-admin', 'admin'],
        ['org-1:u-member', 'member'],
    ])

let users = seedUsers()
let memberships = seedMemberships()

const memberKey = (organizationId: string, userId: string): string =>
    `${organizationId}:${userId}`

/**
 * An in-memory repository that enforces the real state machine: a token is spent
 * once, status transitions are conditional, and a membership is added in the same
 * accept step. It is not a "returns success" stub.
 */
class FakeInvitationRepository {
    readonly rows: StoredInvitation[] = []

    reset(): void {
        this.rows.length = 0
    }

    seed(overrides: Partial<StoredInvitation> = {}): StoredInvitation {
        const row: StoredInvitation = {
            id: `inv-${String(this.rows.length + 1)}`,
            organizationId: 'org-1',
            email: 'invitee@example.com',
            role: 'member',
            status: 'pending',
            tokenHash: hashOrganizationInvitationToken('seed-token-'.repeat(4)),
            inviterId: 'u-owner',
            expiresAt: new Date(now.getTime() + ORGANIZATION_INVITATION_TTL_MS),
            acceptedAt: null,
            declinedAt: null,
            revokedAt: null,
            createdAt: now,
            ...overrides,
        }
        this.rows.push(row)
        return row
    }

    private toRow(
        row: StoredInvitation,
        at: Date = new Date()
    ): OrganizationInvitationRow {
        return {
            id: row.id,
            organizationId: row.organizationId,
            email: row.email,
            role: row.role,
            status: deriveInvitationStatus(row.status, row.expiresAt, at),
            expiresAt: row.expiresAt,
            invitedByEmail: users.get(row.inviterId)?.email ?? null,
            createdAt: row.createdAt,
        }
    }

    insert(input: {
        readonly organizationId: string
        readonly email: string
        readonly role: OrganizationRole
        readonly tokenHash: string
        readonly inviterId: string
        readonly expiresAt: Date
    }) {
        const duplicate = this.rows.some(
            (row) =>
                row.tokenHash === input.tokenHash ||
                (row.organizationId === input.organizationId &&
                    row.email === input.email &&
                    row.status === 'pending' &&
                    row.expiresAt.getTime() > now.getTime())
        )
        if (duplicate) return Effect.succeed(null)
        const row: StoredInvitation = {
            id: `inv-${String(this.rows.length + 1)}`,
            organizationId: input.organizationId,
            email: input.email,
            role: input.role,
            status: 'pending',
            tokenHash: input.tokenHash,
            inviterId: input.inviterId,
            expiresAt: input.expiresAt,
            acceptedAt: null,
            declinedAt: null,
            revokedAt: null,
            createdAt: now,
        }
        this.rows.push(row)
        return Effect.succeed(this.toRow(row))
    }

    list(organizationId: string, at: Date) {
        return Effect.succeed(
            this.rows
                .filter((row) => row.organizationId === organizationId)
                .map((row) => this.toRow(row, at))
        )
    }

    pendingExists(organizationId: string, email: string, at: Date) {
        return Effect.succeed(
            this.rows.some(
                (row) =>
                    row.organizationId === organizationId &&
                    row.email === email &&
                    deriveInvitationStatus(row.status, row.expiresAt, at) ===
                        'pending'
            )
        )
    }

    previewByToken(tokenHash: string, at: Date) {
        const row = this.rows.find((entry) => entry.tokenHash === tokenHash)
        if (row === undefined) return Effect.succeed(null)
        const found: OrganizationInvitationPreviewRow = {
            organizationId: row.organizationId,
            organizationName: 'Acme',
            organizationSlug: 'acme',
            email: row.email,
            role: row.role,
            status: deriveInvitationStatus(row.status, row.expiresAt, at),
            expiresAt: row.expiresAt,
        }
        return Effect.succeed(found)
    }

    accept(
        tokenHash: string,
        userId: string,
        email: string,
        at: Date
    ): Effect.Effect<AcceptOutcome> {
        const row = this.rows.find((entry) => entry.tokenHash === tokenHash)
        if (
            row === undefined ||
            deriveInvitationStatus(row.status, row.expiresAt, at) !== 'pending'
        ) {
            return Effect.succeed({ kind: 'not_pending' as const })
        }
        if (row.email.toLowerCase() !== email.toLowerCase()) {
            return Effect.succeed({ kind: 'email_mismatch' as const })
        }
        if (memberships.has(memberKey(row.organizationId, userId))) {
            return Effect.succeed({ kind: 'already_member' as const })
        }
        row.status = 'accepted'
        row.acceptedAt = at
        memberships.set(memberKey(row.organizationId, userId), row.role)
        return Effect.succeed({
            kind: 'accepted' as const,
            accepted: {
                organizationId: row.organizationId,
                email: row.email,
                role: row.role,
            },
        })
    }

    decline(tokenHash: string, email: string, at: Date) {
        const row = this.rows.find((entry) => entry.tokenHash === tokenHash)
        if (
            row === undefined ||
            deriveInvitationStatus(row.status, row.expiresAt, at) !== 'pending'
        ) {
            return Effect.succeed('not_pending' as const)
        }
        if (row.email.toLowerCase() !== email.toLowerCase()) {
            return Effect.succeed('email_mismatch' as const)
        }
        row.status = 'declined'
        row.declinedAt = at
        return Effect.succeed('declined' as const)
    }

    revoke(organizationId: string, invitationId: string, at: Date) {
        const row = this.rows.find(
            (entry) =>
                entry.id === invitationId &&
                entry.organizationId === organizationId
        )
        if (row === undefined) return Effect.succeed('missing' as const)
        if (
            deriveInvitationStatus(row.status, row.expiresAt, at) !== 'pending'
        ) {
            return Effect.succeed('inactive' as const)
        }
        row.status = 'revoked'
        row.revokedAt = at
        return Effect.succeed('revoked' as const)
    }

    findById(organizationId: string, invitationId: string, at: Date) {
        const row = this.rows.find(
            (entry) =>
                entry.id === invitationId &&
                entry.organizationId === organizationId
        )
        return Effect.succeed(row === undefined ? null : this.toRow(row, at))
    }

    resend(input: {
        readonly organizationId: string
        readonly invitationId: string
        readonly tokenHash: string
        readonly expiresAt: Date
        readonly now: Date
    }) {
        const row = this.rows.find(
            (entry) =>
                entry.id === input.invitationId &&
                entry.organizationId === input.organizationId
        )
        if (row === undefined) return Effect.succeed(null)
        if (row.status !== 'pending' && row.status !== 'expired') {
            return Effect.succeed(null)
        }
        row.tokenHash = input.tokenHash
        row.expiresAt = input.expiresAt
        row.status = 'pending'
        return Effect.succeed(this.toRow(row, input.now))
    }
}

class FakeOrganizationRepository {
    findById(id: string) {
        return Effect.succeed(id === 'org-1' ? organization() : null)
    }

    membershipOf(organizationId: string, userId: string) {
        const role = memberships.get(memberKey(organizationId, userId))
        return Effect.succeed(role === undefined ? null : { role })
    }

    memberByEmail(organizationId: string, email: string) {
        for (const [key, role] of memberships.entries()) {
            if (!key.startsWith(`${organizationId}:`)) continue
            const userId = key.slice(organizationId.length + 1)
            if (users.get(userId)?.email.toLowerCase() === email) {
                return Effect.succeed({ userId, role })
            }
        }
        return Effect.succeed(null)
    }

    userAccount(userId: string) {
        return Effect.succeed(users.get(userId) ?? null)
    }
}

class FakeMailer {
    deliver = true
    readonly calls: unknown[] = []

    queueOrganizationInvitation(input: unknown) {
        this.calls.push(input)
        return Effect.succeed({
            outboxId: this.deliver ? 'outbox-1' : null,
            delivered: this.deliver,
            reason: this.deliver ? null : 'smtp_not_configured',
        })
    }
}

describe('OrganizationInvitationService', () => {
    let invitations: FakeInvitationRepository
    let organizations: FakeOrganizationRepository
    let mailer: FakeMailer
    let audit: {
        events: unknown[]
        record: (event: unknown) => Effect.Effect<void>
    }
    let throttleDenied: Partial<Record<string, number>> | null
    let throttleCalls: AttemptThrottleInput[]

    beforeEach(() => {
        users = seedUsers()
        memberships = seedMemberships()
        invitations = new FakeInvitationRepository()
        organizations = new FakeOrganizationRepository()
        mailer = new FakeMailer()
        throttleDenied = null
        throttleCalls = []
        audit = {
            events: [],
            record: (event) => {
                audit.events.push(event)
                return Effect.void
            },
        }
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            service: OrganizationInvitationService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | OrganizationRepository
            | OrganizationInvitationRepository
            | AuditService
            | OrganizationEmailService
            | AttemptThrottle
        >
    ): Effect.Effect<A, E> => {
        const throttle = {
            consume: (input: AttemptThrottleInput) => {
                throttleCalls.push(input)
                const retry = throttleDenied?.[input.key]
                const result: AttemptThrottleResult =
                    retry === undefined
                        ? { allowed: true, remaining: 4 }
                        : { allowed: false, retryAfterSeconds: retry }
                return Effect.succeed(result)
            },
        }
        return Effect.gen(function* () {
            const service = yield* OrganizationInvitationService
            return yield* use(service)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        OrganizationInvitationService,
                        new OrganizationInvitationService.live()
                    ),
                    Layer.succeed(
                        OrganizationInvitationRepository,
                        invitations as never
                    ),
                    Layer.succeed(
                        OrganizationRepository,
                        organizations as never
                    ),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(AuditService, audit as never),
                    Layer.succeed(OrganizationEmailService, mailer as never),
                    Layer.succeed(AttemptThrottle, throttle as never)
                )
            )
        )
    }

    const owner = Actor.user('u-owner', 'user')
    const admin = Actor.user('u-admin', 'user')
    const member = Actor.user('u-member', 'user')
    const invitee = Actor.user('u-invitee', 'user')
    const other = Actor.user('u-other', 'user')

    it('stores only the token digest and returns the raw token once', async () => {
        const issued = await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    email: 'Invitee@Example.com',
                    role: 'member',
                })
            )
        )

        expect(issued.token.length).toBeGreaterThanOrEqual(40)
        expect(issued.invitation.email).toBe('invitee@example.com')
        expect(issued.invitation.role).toBe('member')
        expect(issued.invitation.status).toBe('pending')
        expect(issued.emailDelivered).toBe(true)
        expect(issued.emailReason).toBeNull()
        expect(invitations.rows[0]?.tokenHash).toBe(
            hashOrganizationInvitationToken(issued.token)
        )
        expect(invitations.rows[0]?.tokenHash).not.toBe(issued.token)
        expect(audit.events).toContainEqual(
            expect.objectContaining({
                action: 'organization-invitation-created',
            })
        )
        expect(mailer.calls).toHaveLength(1)
    })

    it('refuses an actor who is not in the organization, and a plain member', async () => {
        const outsider = await Effect.runPromise(
            Effect.flip(
                run(other, (service) =>
                    service.create('org-1', {
                        email: 'invitee@example.com',
                        role: 'member',
                    })
                )
            )
        )
        expect(outsider).toBeInstanceOf(OrganizationForbidden)

        const plainMember = await Effect.runPromise(
            Effect.flip(
                run(member, (service) =>
                    service.create('org-1', {
                        email: 'invitee@example.com',
                        role: 'member',
                    })
                )
            )
        )
        expect(plainMember).toBeInstanceOf(OrganizationForbidden)
        expect(invitations.rows).toHaveLength(0)
    })

    it('never invites an owner, and never lets an admin invite an admin', async () => {
        const ownerTarget = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        email: 'invitee@example.com',
                        role: 'owner',
                    })
                )
            )
        )
        expect(ownerTarget).toBeInstanceOf(OrganizationForbidden)

        const adminTarget = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) =>
                    service.create('org-1', {
                        email: 'invitee@example.com',
                        role: 'admin',
                    })
                )
            )
        )
        expect(adminTarget).toBeInstanceOf(OrganizationForbidden)
        expect(invitations.rows).toHaveLength(0)
    })

    it('lets a platform administrator administer without a membership', async () => {
        const platformAdmin = Actor.user('u-platform', 'admin')
        users.set('u-platform', {
            id: 'u-platform',
            email: 'platform@example.com',
            name: 'Platform',
        })

        const issued = await Effect.runPromise(
            run(platformAdmin, (service) =>
                service.create('org-1', {
                    email: 'invitee@example.com',
                    role: 'member',
                })
            )
        )
        expect(issued.invitation.status).toBe('pending')
        users.delete('u-platform')
    })

    it('refuses a member email and a duplicate pending invitation, but allows an existing account', async () => {
        const alreadyMember = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        email: 'member@example.com',
                        role: 'member',
                    })
                )
            )
        )
        expect(alreadyMember).toBeInstanceOf(OrganizationConflict)

        await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    email: 'invitee@example.com',
                    role: 'member',
                })
            )
        )
        const duplicate = await Effect.runPromise(
            Effect.flip(
                run(owner, (service) =>
                    service.create('org-1', {
                        email: 'invitee@example.com',
                        role: 'viewer',
                    })
                )
            )
        )
        expect(duplicate).toBeInstanceOf(OrganizationConflict)

        // An account that is not a member is explicitly inviteable.
        const existingAccount = await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    email: 'other@example.com',
                    role: 'viewer',
                })
            )
        )
        expect(existingAccount.invitation.email).toBe('other@example.com')
    })

    it('previews by the raw token and reports an expired row as expired', async () => {
        const token = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(token),
            expiresAt: new Date(now.getTime() - 1000),
        })

        const preview = await Effect.runPromise(
            run(other, (service) => service.preview(token))
        )
        expect(preview).toMatchObject({
            organizationName: 'Acme',
            organizationSlug: 'acme',
            status: 'expired',
        })

        const unknown = await Effect.runPromise(
            Effect.flip(run(other, (service) => service.preview('nope')))
        )
        expect(unknown).toBeInstanceOf(OrganizationInvitationInvalid)
    })

    it('derives the list status from timestamps and filters on it', async () => {
        invitations.seed({ email: 'one@example.com' })
        invitations.seed({
            email: 'two@example.com',
            expiresAt: new Date(now.getTime() - 1000),
        })

        const all = await Effect.runPromise(
            run(member, (service) => service.list('org-1', undefined))
        )
        expect(all.map((row) => row.status).sort()).toEqual([
            'expired',
            'pending',
        ])

        const expired = await Effect.runPromise(
            run(member, (service) => service.list('org-1', 'expired'))
        )
        expect(expired).toHaveLength(1)
        expect(expired[0]?.email).toBe('two@example.com')
    })

    it('accepts exactly once, adds the membership and refuses the second accept', async () => {
        const token = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(token),
            email: 'invitee@example.com',
        })

        const accepted = await Effect.runPromise(
            run(invitee, (service) => service.accept(token))
        )
        expect(accepted).toEqual({ organizationId: 'org-1', role: 'member' })
        expect(memberships.get('org-1:u-invitee')).toBe('member')
        expect(invitations.rows[0]?.status).toBe('accepted')
        expect(invitations.rows[0]?.acceptedAt).toBeInstanceOf(Date)
        expect(audit.events).toContainEqual(
            expect.objectContaining({
                action: 'organization-invitation-accepted',
                actorId: 'u-invitee',
            })
        )

        const replay = await Effect.runPromise(
            Effect.flip(run(invitee, (service) => service.accept(token)))
        )
        expect(replay).toBeInstanceOf(OrganizationInvitationInvalid)
    })

    it('refuses an accept from an account the invitation does not name', async () => {
        const token = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(token),
            email: 'invitee@example.com',
        })

        const refused = await Effect.runPromise(
            Effect.flip(run(other, (service) => service.accept(token)))
        )
        expect(refused).toBeInstanceOf(OrganizationForbidden)
        expect(invitations.rows[0]?.status).toBe('pending')
    })

    it('maps an accept by an existing member to a conflict without spending the token', async () => {
        const token = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(token),
            email: 'member@example.com',
        })

        const refused = await Effect.runPromise(
            Effect.flip(run(member, (service) => service.accept(token)))
        )
        expect(refused).toBeInstanceOf(OrganizationConflict)
        expect(invitations.rows[0]?.status).toBe('pending')
    })

    it('declines once and refuses the second decline', async () => {
        const token = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(token),
            email: 'invitee@example.com',
        })

        await Effect.runPromise(
            run(invitee, (service) => service.decline(token))
        )
        expect(invitations.rows[0]?.status).toBe('declined')
        expect(invitations.rows[0]?.declinedAt).toBeInstanceOf(Date)

        const replay = await Effect.runPromise(
            Effect.flip(run(invitee, (service) => service.decline(token)))
        )
        expect(replay).toBeInstanceOf(OrganizationInvitationInvalid)
    })

    it('revokes only a pending invitation, then refuses accept and a second revoke', async () => {
        const token = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(token),
        })

        await Effect.runPromise(
            run(admin, (service) => service.revoke('org-1', 'inv-1'))
        )
        expect(invitations.rows[0]?.status).toBe('revoked')

        const acceptAfterRevoke = await Effect.runPromise(
            Effect.flip(run(invitee, (service) => service.accept(token)))
        )
        expect(acceptAfterRevoke).toBeInstanceOf(OrganizationInvitationInvalid)

        const secondRevoke = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.revoke('org-1', 'inv-1'))
            )
        )
        expect(secondRevoke).toBeInstanceOf(OrganizationInvitationInvalid)

        const missing = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.revoke('org-1', 'missing'))
            )
        )
        expect(missing).toBeInstanceOf(OrganizationInvitationNotFound)
    })

    it('does not fail the invitation when mail delivery fails', async () => {
        mailer.deliver = false
        const issued = await Effect.runPromise(
            run(owner, (service) =>
                service.create('org-1', {
                    email: 'invitee@example.com',
                    role: 'member',
                })
            )
        )
        expect(issued.invitation.status).toBe('pending')
        expect(issued.emailDelivered).toBe(false)
        expect(issued.emailReason).toBe('smtp_not_configured')
        expect(issued.token.length).toBeGreaterThanOrEqual(40)
    })

    it('resends a pending invitation: rotates the token, extends expiry and refreshes the mail', async () => {
        const oldToken = mintOrganizationInvitationToken()
        invitations.seed({
            tokenHash: hashOrganizationInvitationToken(oldToken),
            expiresAt: new Date(now.getTime() + 60_000),
        })

        const issued = await Effect.runPromise(
            run(admin, (service) => service.resend('org-1', 'inv-1'))
        )

        expect(issued.token).not.toBe(oldToken)
        expect(issued.token.length).toBeGreaterThanOrEqual(40)
        expect(invitations.rows[0]?.tokenHash).toBe(
            hashOrganizationInvitationToken(issued.token)
        )
        expect(invitations.rows[0]?.status).toBe('pending')
        expect(issued.invitation.status).toBe('pending')
        expect(issued.invitation.invitedByEmail).toBe('owner@example.com')
        expect(issued.emailDelivered).toBe(true)
        expect(issued.emailReason).toBeNull()
        expect(mailer.calls).toContainEqual(
            expect.objectContaining({
                invitationId: 'inv-1',
                token: issued.token,
                refresh: true,
            })
        )
        expect(audit.events).toContainEqual(
            expect.objectContaining({
                action: 'organization-invitation-created',
                actorId: 'u-admin',
                targetId: 'inv-1',
                detail: expect.objectContaining({
                    organizationId: 'org-1',
                    resend: true,
                }),
            })
        )
        // The old token no longer previews: the rotation invalidated it.
        const oldPreview = await Effect.runPromise(
            Effect.flip(run(other, (service) => service.preview(oldToken)))
        )
        expect(oldPreview).toBeInstanceOf(OrganizationInvitationInvalid)
    })

    it('resends an expired invitation, restoring it to pending with a fresh deadline', async () => {
        invitations.seed({
            status: 'pending',
            expiresAt: new Date(now.getTime() - 1000),
        })

        const issued = await Effect.runPromise(
            run(owner, (service) => service.resend('org-1', 'inv-1'))
        )

        expect(issued.invitation.status).toBe('pending')
        expect(issued.invitation.expiresAt.getTime()).toBeGreaterThan(
            now.getTime()
        )
        expect(invitations.rows[0]?.status).toBe('pending')
    })

    it('refuses resending accepted, declined or revoked invitations and missing or cross-tenant rows', async () => {
        invitations.seed({ status: 'accepted' })
        const accepted = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(accepted).toBeInstanceOf(OrganizationInvitationInvalid)

        const stored = invitations.rows[0]
        if (stored !== undefined) stored.status = 'declined'
        const declined = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(declined).toBeInstanceOf(OrganizationInvitationInvalid)

        if (stored !== undefined) stored.status = 'revoked'
        const revoked = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(revoked).toBeInstanceOf(OrganizationInvitationInvalid)

        invitations.seed({ organizationId: 'org-2' })
        const crossTenant = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-2'))
            )
        )
        expect(crossTenant).toBeInstanceOf(OrganizationInvitationNotFound)

        const missing = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'nope'))
            )
        )
        expect(missing).toBeInstanceOf(OrganizationInvitationNotFound)
    })

    it('enforces the admin rank ceiling on resend', async () => {
        invitations.seed({ role: 'admin' })
        const adminTarget = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(adminTarget).toBeInstanceOf(OrganizationForbidden)

        const memberCaller = await Effect.runPromise(
            Effect.flip(
                run(member, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(memberCaller).toBeInstanceOf(OrganizationForbidden)

        const outsider = await Effect.runPromise(
            Effect.flip(
                run(other, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(outsider).toBeInstanceOf(OrganizationForbidden)
    })

    it('throttles resends per invitation cooldown/hour and per inviter hour', async () => {
        invitations.seed()
        const cooldownKey =
            'organization-invitation-resend:org-1:inv-1:cooldown'
        throttleDenied = { [cooldownKey]: 42 }
        const cooldown = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-1'))
            )
        )
        expect(cooldown).toBeInstanceOf(OrganizationInvitationRateLimited)
        expect(
            (cooldown as OrganizationInvitationRateLimited).retryAfterSeconds
        ).toBe(42)
        expect(invitations.rows[0]?.tokenHash).toBe(
            hashOrganizationInvitationToken('seed-token-'.repeat(4))
        )

        throttleDenied = null
        // Only the successful attempt's throttle calls are asserted below.
        throttleCalls = []
        const issued = await Effect.runPromise(
            run(admin, (service) => service.resend('org-1', 'inv-1'))
        )
        expect(issued.token.length).toBeGreaterThanOrEqual(40)
        expect(throttleCalls.map((call) => call.key)).toEqual([
            cooldownKey,
            'organization-invitation-resend:org-1:inv-1:hour',
            'organization-invitation-resend:actor:u-admin:hour',
        ])
        expect(throttleCalls[0]?.limit).toBe(1)
        expect(throttleCalls[0]?.windowMs).toBe(60_000)
        expect(throttleCalls[1]?.limit).toBe(5)
        expect(throttleCalls[1]?.windowMs).toBe(60 * 60_000)
        expect(throttleCalls[2]?.limit).toBe(10)
        expect(throttleCalls[2]?.windowMs).toBe(60 * 60_000)

        invitations.seed({ email: 'second@example.com' })
        throttleDenied = {
            'organization-invitation-resend:org-1:inv-2:hour': 7,
        }
        const hourly = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-2'))
            )
        )
        expect(hourly).toBeInstanceOf(OrganizationInvitationRateLimited)
        expect(
            (hourly as OrganizationInvitationRateLimited).retryAfterSeconds
        ).toBe(7)

        throttleDenied = {
            'organization-invitation-resend:actor:u-admin:hour': 9,
        }
        const actorHourly = await Effect.runPromise(
            Effect.flip(
                run(admin, (service) => service.resend('org-1', 'inv-2'))
            )
        )
        expect(actorHourly).toBeInstanceOf(OrganizationInvitationRateLimited)
        expect(
            (actorHourly as OrganizationInvitationRateLimited).retryAfterSeconds
        ).toBe(9)
    })
})
