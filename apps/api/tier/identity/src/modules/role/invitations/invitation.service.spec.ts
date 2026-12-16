import { Effect, Layer } from 'effect'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
    Actor,
    Correlation,
    CurrentActor,
    HttpRequest,
    systemRequest,
    type Ambient,
} from '@n0safe-labs/effect-core'
import { ForbiddenError } from '@n0safe-labs/errors'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { AuditService } from '@identity/modules/audit/audit.service'
import { RoleService } from '@identity/modules/role/role.service'
import { StepUpService } from '@identity/modules/step-up/step-up.service'

import { EmailOutboxService } from './email/email-outbox.service'
import {
    AttemptThrottle,
    type AttemptThrottleResult,
} from './identity-attempt-throttle.service'
import {
    InvitationAlreadyPending,
    InvitationForbidden,
    InvitationInvalid,
    InvitationNotFound,
    InvitationRateLimited,
} from './invitation.errors'
import {
    InvitationRepository,
    type InvitationRow,
} from './invitation.repository'
import {
    assertRoleInvitable,
    hashInvitationToken,
    InvitationService,
} from './invitation.service'

const invitation = (overrides: Partial<InvitationRow> = {}): InvitationRow => ({
    id: '11111111-1111-4111-8111-111111111111',
    email: 'new@example.com',
    role: 'operator',
    createdBy: 'a1',
    createdAt: new Date('2026-11-16T12:00:00Z'),
    expiresAt: new Date('2026-11-19T12:00:00Z'),
    usedAt: null,
    revokedAt: null,
    status: 'pending',
    invitedBy: 'Ada',
    emailDelivered: true,
    ...overrides,
})

describe('assertRoleInvitable', () => {
    it('never lets ANY role invite superAdmin, including the owner', () => {
        expect(assertRoleInvitable('superAdmin', 'superAdmin')).not.toBeNull()
        expect(assertRoleInvitable('admin', 'superAdmin')).not.toBeNull()
    })

    it('allows only roles strictly below the inviter', () => {
        expect(assertRoleInvitable('admin', 'operator')).toBeNull()
        expect(assertRoleInvitable('admin', 'admin')).not.toBeNull()
        expect(assertRoleInvitable('operator', 'viewer')).not.toBeNull()
    })
})

describe('InvitationService', () => {
    const repo = {
        insert: vi.fn(),
        list: vi.fn(),
        emailTaken: vi.fn(),
        pendingForEmail: vi.fn(),
        pendingByToken: vi.fn(),
        previewByToken: vi.fn(),
        inviterRole: vi.fn(),
        findById: vi.fn(),
        resend: vi.fn(),
        revoke: vi.fn(),
        accept: vi.fn(),
    }
    const throttle = vi.fn((): Effect.Effect<AttemptThrottleResult> =>
        Effect.succeed({ allowed: true, remaining: 0 })
    )
    const roles = { isKnownPlatformRole: vi.fn(), platformRole: vi.fn() }
    const audit = { record: vi.fn(() => Effect.void) }

    beforeEach(() => {
        vi.clearAllMocks()
        repo.insert.mockImplementation(() => Effect.succeed(invitation()))
        repo.list.mockImplementation(() => Effect.succeed([invitation()]))
        repo.emailTaken.mockImplementation(() => Effect.succeed(false))
        repo.pendingForEmail.mockImplementation(() => Effect.succeed(false))
        repo.pendingByToken.mockImplementation(() =>
            Effect.succeed({
                id: '11111111-1111-4111-8111-111111111111',
                email: 'new@example.com',
                role: 'operator',
                createdBy: 'inviter-1',
            })
        )
        repo.inviterRole.mockImplementation(() => Effect.succeed('admin'))
        repo.findById.mockImplementation(() => Effect.succeed(invitation()))
        repo.resend.mockImplementation((input: { expiresAt: Date }) =>
            Effect.succeed(
                invitation({
                    expiresAt: input.expiresAt,
                    status: 'pending',
                    emailDelivered: null,
                })
            )
        )
        throttle.mockClear()
        throttle.mockImplementation(() =>
            Effect.succeed({ allowed: true as const, remaining: 0 })
        )
        repo.revoke.mockImplementation(() => Effect.succeed('revoked'))
        repo.accept.mockImplementation(() =>
            Effect.succeed({
                userId: 'u-new',
                email: 'new@example.com',
                role: 'operator',
            })
        )
        roles.isKnownPlatformRole.mockImplementation(() => Effect.succeed(true))
        roles.platformRole.mockImplementation((name: string) =>
            Effect.succeed({
                id: `role-${name}`,
                name,
                scope: 'platform',
                resourceId: null,
                rank: 0,
                label: name,
                description: null,
                color: null,
                isSystem: true,
                permissions: [],
                assignedCount: 0,
                source: 'builtin',
            })
        )
        audit.record.mockImplementation(() => Effect.void)
    })

    const run = <A, E>(
        actor: Actor,
        use: (
            invitations: InvitationService['Service']
        ) => Effect.Effect<
            A,
            E,
            | Ambient
            | DatabasePort
            | InvitationRepository
            | RoleService
            | StepUpService
            | AuditService
            | EmailOutboxService
            | AttemptThrottle
        >,
        stepUp: 'ok' | 'missing' = 'ok'
    ): Effect.Effect<A, E> =>
        Effect.gen(function* () {
            const invitations = yield* InvitationService
            return yield* use(invitations)
        }).pipe(
            Effect.provide(
                Layer.mergeAll(
                    Layer.succeed(
                        InvitationService,
                        new InvitationService.live(repo, {
                            queueInvitation: () =>
                                Effect.succeed({
                                    outboxId: 'outbox-1',
                                    delivered: true,
                                    reason: null,
                                }),
                            queueMessage: () =>
                                Effect.succeed({
                                    outboxId: 'outbox-1',
                                    delivered: true,
                                    reason: null,
                                }),
                            flush: () => Effect.succeed({ sent: 0, failed: 0 }),
                        })
                    ),
                    Layer.succeed(InvitationRepository, repo),
                    Layer.succeed(CurrentActor, actor),
                    Layer.succeed(Correlation, { id: 'test' }),
                    Layer.succeed(HttpRequest, systemRequest),
                    Layer.succeed(DatabasePort, {} as never),
                    Layer.succeed(RoleService, roles as never),
                    Layer.succeed(AuditService, audit as never),
                    Layer.succeed(EmailOutboxService, {
                        queueInvitation: () =>
                            Effect.succeed({
                                outboxId: 'outbox-1',
                                delivered: true,
                                reason: null,
                            }),
                        queueMessage: () =>
                            Effect.succeed({
                                outboxId: 'outbox-1',
                                delivered: true,
                                reason: null,
                            }),
                        flush: () => Effect.succeed({ sent: 0, failed: 0 }),
                    } as unknown as EmailOutboxService['Service']),
                    Layer.succeed(AttemptThrottle, {
                        consume: throttle,
                    } as unknown as AttemptThrottle['Service']),
                    Layer.succeed(StepUpService, {
                        assertCritical: () =>
                            stepUp === 'ok'
                                ? Effect.void
                                : Effect.fail(
                                      new ForbiddenError('step-up required')
                                  ),
                        status: () => Effect.die(new Error('unused')),
                    } as unknown as StepUpService['Service'])
                )
            )
        )

    const body = { email: 'New@Example.com', role: 'operator' }

    it('refuses an actor without `user:create`', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('u1', 'operator'), (i) => i.create(body))
            )
        )

        expect(outcome).toBeInstanceOf(InvitationForbidden)
        expect(repo.insert).not.toHaveBeenCalled()
    })

    it('refuses a role at or above the inviter, and any superAdmin invitation', async () => {
        for (const role of ['admin', 'superAdmin']) {
            const outcome = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (i) =>
                        i.create({ ...body, role })
                    )
                )
            )
            expect(outcome).toBeInstanceOf(InvitationForbidden)
        }
        expect(repo.insert).not.toHaveBeenCalled()
    })

    it('requires a passkey step-up for a privileged role, and stores only the hash', async () => {
        const refused = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (i) => i.create(body), 'missing')
            )
        )
        expect(refused).toBeInstanceOf(InvitationForbidden)

        const issued = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (i) => i.create(body))
        )

        expect(issued.invitation).toMatchObject(invitation())
        expect(issued.invitation.emailDelivered).toBe(true)
        expect(issued.emailDelivered).toBe(true)
        expect(issued.token.length).toBeGreaterThanOrEqual(40)
        expect(repo.insert).toHaveBeenCalledWith(
            expect.objectContaining({
                tokenHash: hashInvitationToken(issued.token),
                email: 'new@example.com',
                role: 'operator',
                createdBy: 'a1',
            })
        )
        // The raw token must never reach the row.
        expect(JSON.stringify(repo.insert.mock.calls[0]?.[0])).not.toContain(
            issued.token
        )
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({ action: 'invite-created' })
        )
    })

    it('refuses a role the catalogue does not know, and an email already taken', async () => {
        roles.platformRole.mockImplementationOnce(() => Effect.succeed(null))
        const unknown = await Effect.runPromise(
            Effect.flip(run(Actor.user('a1', 'admin'), (i) => i.create(body)))
        )
        expect(unknown).toBeInstanceOf(InvitationInvalid)

        repo.emailTaken.mockImplementationOnce(() => Effect.succeed(true))
        const taken = await Effect.runPromise(
            Effect.flip(run(Actor.user('a1', 'admin'), (i) => i.create(body)))
        )
        expect(taken).toBeInstanceOf(InvitationInvalid)
        expect(repo.insert).not.toHaveBeenCalled()
    })

    it('refuses a second pending invitation for the same address, case-insensitively', async () => {
        repo.pendingForEmail.mockImplementationOnce(() => Effect.succeed(true))

        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (i) =>
                    i.create({ email: 'NEW@example.com', role: 'operator' })
                )
            )
        )

        expect(outcome).toBeInstanceOf(InvitationAlreadyPending)
        expect(outcome).toMatchObject({ email: 'new@example.com' })
        expect(repo.pendingForEmail).toHaveBeenCalledWith('new@example.com')
        expect(repo.insert).not.toHaveBeenCalled()
        expect(audit.record).not.toHaveBeenCalled()
    })

    it('lists only for an actor holding `user:list`', async () => {
        const refused = await Effect.runPromise(
            Effect.flip(run(Actor.user('u1', 'user'), (i) => i.list('pending')))
        )
        expect(refused).toBeInstanceOf(InvitationForbidden)

        const rows = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (i) => i.list('pending'))
        )
        expect(rows).toHaveLength(1)
        expect(rows[0]).toMatchObject({
            id: '11111111-1111-4111-8111-111111111111',
            status: 'pending',
        })
        expect(repo.list).toHaveBeenCalledWith('pending')
    })

    it('refuses a revocation without `user:create`, before touching the row', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('u1', 'user'), (i) =>
                    i.revoke('11111111-1111-4111-8111-111111111111')
                )
            )
        )

        expect(outcome).toBeInstanceOf(InvitationForbidden)
        expect(repo.revoke).not.toHaveBeenCalled()
    })

    it('distinguishes a missing invitation from one no longer revocable', async () => {
        repo.revoke.mockImplementationOnce(() => Effect.succeed('missing'))
        const missing = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (i) =>
                    i.revoke('11111111-1111-4111-8111-111111111111')
                )
            )
        )
        expect(missing).toBeInstanceOf(InvitationNotFound)

        repo.revoke.mockImplementationOnce(() => Effect.succeed('inactive'))
        const inactive = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (i) =>
                    i.revoke('11111111-1111-4111-8111-111111111111')
                )
            )
        )
        expect(inactive).toBeInstanceOf(InvitationInvalid)
    })

    describe('resend', () => {
        it('rotates the token, extends expiry and re-queues the email', async () => {
            let queued: Record<string, unknown> | null = null
            const issued = await Effect.runPromise(
                Effect.gen(function* () {
                    const invitations = yield* InvitationService
                    return yield* invitations.resend(
                        '11111111-1111-4111-8111-111111111111'
                    )
                }).pipe(
                    Effect.provide(
                        Layer.mergeAll(
                            Layer.succeed(EmailOutboxService, {
                                queueInvitation: (input: unknown) => {
                                    queued = input as Record<string, unknown>
                                    return Effect.succeed({
                                        outboxId: 'outbox-1',
                                        delivered: false,
                                        reason: 'smtp_not_configured: x',
                                    })
                                },
                                queueMessage: () =>
                                    Effect.succeed({
                                        outboxId: 'outbox-1',
                                        delivered: false,
                                        reason: null,
                                    }),
                                flush: () =>
                                    Effect.succeed({
                                        sent: 0,
                                        failed: 0,
                                    }),
                            } as never),
                            Layer.succeed(InvitationRepository, repo as never),
                            Layer.succeed(
                                CurrentActor,
                                Actor.user('a1', 'admin')
                            ),
                            Layer.succeed(Correlation, { id: 'test' }),
                            Layer.succeed(HttpRequest, systemRequest),
                            Layer.succeed(DatabasePort, {} as never),
                            Layer.succeed(RoleService, roles as never),
                            Layer.succeed(AuditService, audit as never),
                            Layer.succeed(AttemptThrottle, {
                                consume: throttle,
                            } as never),
                            Layer.succeed(StepUpService, {
                                assertCritical: () => Effect.void,
                                status: () => Effect.die(new Error('unused')),
                            } as unknown as StepUpService['Service']),
                            Layer.succeed(
                                InvitationService,
                                new InvitationService.live(repo, {
                                    queueInvitation: (input: unknown) => {
                                        queued = input as Record<
                                            string,
                                            unknown
                                        >
                                        return Effect.succeed({
                                            outboxId: 'outbox-1',
                                            delivered: false,
                                            reason: 'smtp_not_configured: x',
                                        })
                                    },
                                    queueMessage: () =>
                                        Effect.succeed({
                                            outboxId: 'outbox-1',
                                            delivered: false,
                                            reason: null,
                                        }),
                                    flush: () =>
                                        Effect.succeed({
                                            sent: 0,
                                            failed: 0,
                                        }),
                                })
                            )
                        )
                    )
                )
            )

            expect(issued.token.length).toBeGreaterThanOrEqual(40)
            expect(issued.token).not.toBe(invitation().id)
            expect(issued.invitation.expiresAt.getTime()).toBeGreaterThan(
                Date.now() + 71 * 60 * 60 * 1000
            )
            expect(issued.emailDelivered).toBe(false)
            expect(issued.emailReason).toContain('smtp_not_configured')
            expect(repo.resend).toHaveBeenCalledWith(
                expect.objectContaining({
                    id: '11111111-1111-4111-8111-111111111111',
                    tokenHash: hashInvitationToken(issued.token),
                    expiresAt: expect.any(Date),
                })
            )
            expect(
                JSON.stringify(repo.resend.mock.calls[0]?.[0])
            ).not.toContain(issued.token)
            expect(queued).toMatchObject({
                invitationId: '11111111-1111-4111-8111-111111111111',
                refresh: true,
                token: issued.token,
            })
            expect(audit.record).toHaveBeenCalledWith(
                expect.objectContaining({
                    action: 'invite-created',
                    detail: expect.objectContaining({ resend: true }),
                })
            )
        })

        it('enforces the cooldown/rate limit before rotating the token', async () => {
            throttle.mockImplementationOnce(() =>
                Effect.succeed({
                    allowed: false as const,
                    retryAfterSeconds: 45,
                })
            )
            const failure = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (i) =>
                        i.resend('11111111-1111-4111-8111-111111111111')
                    )
                )
            )
            expect(failure).toBeInstanceOf(InvitationRateLimited)
            expect(failure).toMatchObject({ retryAfterSeconds: 45 })
            expect(repo.resend).not.toHaveBeenCalled()
        })

        it('refuses non-inviters and invitations that are no longer resendable', async () => {
            const denied = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('u1', 'user'), (i) =>
                        i.resend('11111111-1111-4111-8111-111111111111')
                    )
                )
            )
            expect(denied).toBeInstanceOf(InvitationForbidden)

            repo.findById.mockImplementationOnce(() =>
                Effect.succeed(
                    invitation({ status: 'used', usedAt: new Date() })
                )
            )
            const used = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (i) =>
                        i.resend('11111111-1111-4111-8111-111111111111')
                    )
                )
            )
            expect(used).toBeInstanceOf(InvitationInvalid)
            expect(repo.resend).not.toHaveBeenCalled()

            repo.findById.mockImplementationOnce(() =>
                Effect.succeed(invitation({ role: 'admin' }))
            )
            const higherRole = await Effect.runPromise(
                Effect.flip(
                    run(Actor.user('a1', 'admin'), (i) =>
                        i.resend('11111111-1111-4111-8111-111111111111')
                    )
                )
            )
            expect(higherRole).toBeInstanceOf(InvitationForbidden)
            expect(repo.resend).not.toHaveBeenCalled()
        })
    })

    it('previews a token in any state by its hash, and refuses an unknown one', async () => {
        repo.previewByToken.mockImplementationOnce(() =>
            Effect.succeed({
                email: 'new@example.com',
                role: 'operator',
                invitedBy: 'Ada',
                expiresAt: new Date('2026-11-19T12:00:00Z'),
                status: 'expired',
            })
        )
        const row = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (i) => i.preview('x'.repeat(43)))
        )
        expect(row).toMatchObject({ invitedBy: 'Ada', status: 'expired' })
        expect(repo.previewByToken).toHaveBeenCalledWith(
            hashInvitationToken('x'.repeat(43)),
            expect.any(Date)
        )

        repo.previewByToken.mockImplementationOnce(() => Effect.succeed(null))
        const unknown = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (i) => i.preview('y'.repeat(43)))
            )
        )
        expect(unknown).toBeInstanceOf(InvitationInvalid)
    })

    it('accepts a token exactly once and reports a spent one as invalid', async () => {
        const accepted = await Effect.runPromise(
            run(Actor.user('a1', 'admin'), (i) =>
                i.accept({
                    token: 'x'.repeat(43),
                    name: 'New User',
                    password: 'correct horse battery',
                })
            )
        )
        expect(accepted).toMatchObject({
            userId: 'u-new',
            email: 'new@example.com',
            role: 'operator',
        })
        expect(repo.accept).toHaveBeenCalledWith(
            hashInvitationToken('x'.repeat(43)),
            'New User',
            expect.any(String),
            expect.any(Date)
        )
        // Accepting is the new account's own act: the trail names it, not the inviter.
        expect(audit.record).toHaveBeenCalledWith(
            expect.objectContaining({
                action: 'invite-accepted',
                actorId: 'u-new',
                targetId: 'u-new',
            })
        )

        repo.accept.mockImplementationOnce(() => Effect.succeed(null))
        const spent = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('a1', 'admin'), (i) =>
                    i.accept({
                        token: 'x'.repeat(43),
                        name: 'New User',
                        password: 'correct horse battery',
                    })
                )
            )
        )
        expect(spent).toBeInstanceOf(InvitationInvalid)
    })

    it('refuses the account that issued the invitation as its acceptor', async () => {
        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('inviter-1', 'admin'), (i) =>
                    i.accept({
                        token: 'x'.repeat(43),
                        name: 'New User',
                        password: 'correct horse battery',
                    })
                )
            )
        )

        expect(outcome).toBeInstanceOf(InvitationForbidden)
        expect(repo.accept).not.toHaveBeenCalled()
    })

    it('refuses a role the inviter may no longer grant at accept time', async () => {
        repo.inviterRole.mockImplementationOnce(() => Effect.succeed('user'))

        const outcome = await Effect.runPromise(
            Effect.flip(
                run(Actor.user('invitee', 'user'), (i) =>
                    i.accept({
                        token: 'x'.repeat(43),
                        name: 'New User',
                        password: 'correct horse battery',
                    })
                )
            )
        )

        expect(outcome).toBeInstanceOf(InvitationInvalid)
        expect(repo.accept).not.toHaveBeenCalled()
    })
})
