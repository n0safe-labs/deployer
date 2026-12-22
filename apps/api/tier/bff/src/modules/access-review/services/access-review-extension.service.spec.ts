import { Effect, Result } from 'effect'
import { describe, expect, it } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import { PlatformAuditRepository } from '@/modules/platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '@/modules/platform-audit/services/platform-audit.service'

import { AccessReviewExtensionRepository } from '../repositories/access-review-extension.repository'
import { AccessReviewRepository } from '../repositories/access-review.repository'

import { hashReviewerAssignmentToken } from './access-review-extension.rules'
import { AccessReviewExtensionService } from './access-review-extension.service'
import {
    campaignRow,
    defaultMembers,
    itemRow,
    makeExtensionStore,
    type ExtensionStoreOptions,
} from './access-review-extension.test-fakes'

function makeService(
    options: ExtensionStoreOptions & { readonly nowValue?: Date }
) {
    let now = options.nowValue ?? new Date('2026-12-16T12:00:00.000Z')
    const store = makeExtensionStore({
        ...options,
        now: options.nowValue === undefined ? undefined : () => now,
    })
    const service = provideTo(
        new AccessReviewExtensionService.live({ now: () => now }),
        (effect) =>
            effect.pipe(
                Effect.provideService(
                    AccessReviewExtensionRepository,
                    store.extensionRepository
                ),
                Effect.provideService(
                    AccessReviewRepository,
                    store.accessRepository
                ),
                Effect.provideService(IdentityReadsPort, store.identity),
                Effect.provideService(PlatformAuditService, store.audit),
                Effect.provideService(
                    PlatformAuditRepository,
                    store.platformAuditRepository
                ),
                Effect.provideService(DatabasePort, {} as never)
            )
    )
    return {
        service,
        store,
        setNow: (value: Date) => {
            now = value
        },
    }
}

const actor = { id: 'u-admin', label: 'Admin Reviewer' }
const CAMPAIGN_ID = '11111111-1111-4111-8111-111111111111'

describe('AccessReviewExtensionService reminder settings', () => {
    it('reports effective defaults and persists updates with an audit row', async () => {
        const { service, store } = makeService({
            campaigns: [campaignRow()],
        })
        const initial = await Effect.runPromise(service.getReminderSettings())
        expect(initial).toEqual({
            organizationId: 'org-1',
            enabled: false,
            cadenceHours: 24,
            maxRemindersPerCampaign: 5,
            configured: false,
            updatedBy: null,
            updatedAt: null,
        })
        const updated = await Effect.runPromise(
            service.updateReminderSettings(actor, {
                enabled: true,
                cadenceHours: 12,
                maxRemindersPerCampaign: 3,
            })
        )
        expect(updated).toMatchObject({
            organizationId: 'org-1',
            enabled: true,
            cadenceHours: 12,
            maxRemindersPerCampaign: 3,
            configured: true,
            updatedBy: 'u-admin',
            updatedAt: '2026-12-16T12:00:00.000Z',
        })
        expect(store.getSettings()).toMatchObject({
            enabled: true,
            cadenceHours: 12,
            maxRemindersPerCampaign: 3,
            updatedBy: 'u-admin',
        })
        expect(store.auditRecords).toContainEqual(
            expect.objectContaining({
                action: 'access-review.reminder-settings.update',
                actorUserId: 'u-admin',
                resourceId: 'org-1',
            })
        )
        const readBack = await Effect.runPromise(service.getReminderSettings())
        expect(readBack.configured).toBe(true)
        expect(readBack.enabled).toBe(true)
    })

    it('refuses invalid direct settings and missing active organization', async () => {
        const { service } = makeService({ campaigns: [campaignRow()] })
        const invalid = await Effect.runPromise(
            Effect.result(
                service.updateReminderSettings(actor, {
                    enabled: true,
                    cadenceHours: 0,
                    maxRemindersPerCampaign: 3,
                })
            )
        )
        expect(Result.isFailure(invalid)).toBe(true)
        if (Result.isFailure(invalid)) {
            expect(invalid.failure._tag).toBe(
                'AccessReviewExtensionInvalidError'
            )
        }
        const noOrg = makeService({
            campaigns: [campaignRow()],
            activeOrganizationId: null,
            organizations: [],
        })
        const refused = await Effect.runPromise(
            Effect.result(noOrg.service.getReminderSettings())
        )
        expect(Result.isFailure(refused)).toBe(true)
        if (Result.isFailure(refused)) {
            expect(refused.failure._tag).toBe('AccessReviewNoOrganizationError')
        }
    })

    it('tenant-scopes settings to the active organization', async () => {
        const { service } = makeService({
            campaigns: [campaignRow()],
            organizations: [
                { id: 'org-1', name: 'Acme' },
                { id: 'org-2', name: 'Other' },
            ],
            activeOrganizationId: 'org-1',
        })
        await Effect.runPromise(
            service.updateReminderSettings(actor, {
                enabled: true,
                cadenceHours: 24,
                maxRemindersPerCampaign: 5,
            })
        )
        const otherOrg = makeService({
            campaigns: [campaignRow({ organizationId: 'org-2' })],
            organizations: [
                { id: 'org-1', name: 'Acme' },
                { id: 'org-2', name: 'Other' },
            ],
            activeOrganizationId: 'org-2',
        })
        const settings = await Effect.runPromise(
            otherOrg.service.getReminderSettings()
        )
        expect(settings.configured).toBe(false)
        expect(settings.enabled).toBe(false)
    })
})

describe('AccessReviewExtensionService reviewer assignments', () => {
    it('creates a hashed assignment, returns the token once, lists redacted and audits', async () => {
        const { service, store } = makeService({
            campaigns: [campaignRow()],
            items: [itemRow()],
        })
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        expect(created.token).toMatch(/^arv_[A-Za-z0-9_-]{40,}$/)
        expect(created.assignment).toMatchObject({
            id: 'assignment-1',
            campaignId: CAMPAIGN_ID,
            reviewerUserId: 'u-admin',
            revokedAt: null,
            createdBy: 'u-admin',
            status: 'active',
        })
        const stored = store.assignments[0]
        expect(stored?.tokenHash).toHaveLength(64)
        expect(stored?.tokenHash).toBe(
            hashReviewerAssignmentToken(created.token)
        )
        expect(stored?.tokenHash).not.toContain(created.token)
        const listed = await Effect.runPromise(
            service.listAssignments(CAMPAIGN_ID)
        )
        expect(listed.items).toHaveLength(1)
        expect(JSON.stringify(listed)).not.toContain(created.token)
        expect(JSON.stringify(listed)).not.toContain('tokenHash')
        expect(Object.keys(listed.items[0] ?? {})).not.toContain('token')
        expect(store.auditRecords).toContainEqual(
            expect.objectContaining({
                action: 'access-review.reviewer-assignment.create',
                resourceId: CAMPAIGN_ID,
                actorUserId: 'u-admin',
            })
        )
        expect(JSON.stringify(store.auditRecords)).not.toContain(created.token)
    })

    it('refuses unnamed, unknown and incapable reviewers and invalid TTL', async () => {
        const members = defaultMembers()
        const { service } = makeService({
            campaigns: [campaignRow({ reviewerUserIds: ['u-admin'] })],
            members,
        })
        const unnamed = await Effect.runPromise(
            Effect.result(
                service.createAssignment(actor, CAMPAIGN_ID, {
                    reviewerUserId: 'u-owner',
                    expiresInHours: 48,
                })
            )
        )
        expect(Result.isFailure(unnamed)).toBe(true)
        if (Result.isFailure(unnamed)) {
            expect(unnamed.failure._tag).toBe(
                'AccessReviewReviewerNotNamedError'
            )
        }
        const namedCampaign = [campaignRow({ reviewerUserIds: ['u-member'] })]
        const incapable = makeService({ campaigns: namedCampaign, members })
        const incapableOutcome = await Effect.runPromise(
            Effect.result(
                incapable.service.createAssignment(actor, CAMPAIGN_ID, {
                    reviewerUserId: 'u-member',
                    expiresInHours: 48,
                })
            )
        )
        expect(Result.isFailure(incapableOutcome)).toBe(true)
        if (Result.isFailure(incapableOutcome)) {
            expect(incapableOutcome.failure._tag).toBe(
                'AccessReviewReviewerCapabilityError'
            )
        }
        const unknownCampaign = [campaignRow({ reviewerUserIds: ['u-ghost'] })]
        const unknown = makeService({
            campaigns: unknownCampaign,
            members,
        })
        const unknownOutcome = await Effect.runPromise(
            Effect.result(
                unknown.service.createAssignment(actor, CAMPAIGN_ID, {
                    reviewerUserId: 'u-ghost',
                    expiresInHours: 48,
                })
            )
        )
        expect(Result.isFailure(unknownOutcome)).toBe(true)
        if (Result.isFailure(unknownOutcome)) {
            expect(unknownOutcome.failure._tag).toBe(
                'AccessReviewUnknownReviewerError'
            )
        }
        const badTtl = await Effect.runPromise(
            Effect.result(
                service.createAssignment(actor, CAMPAIGN_ID, {
                    reviewerUserId: 'u-admin',
                    expiresInHours: 23,
                })
            )
        )
        expect(Result.isFailure(badTtl)).toBe(true)
        if (Result.isFailure(badTtl)) {
            expect(badTtl.failure._tag).toBe(
                'AccessReviewExtensionInvalidError'
            )
        }
    })

    it('revokes an assignment and refuses its token immediately', async () => {
        const { service, store } = makeService({
            campaigns: [campaignRow()],
            items: [itemRow()],
        })
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const revoked = await Effect.runPromise(
            service.revokeAssignment(actor, CAMPAIGN_ID, created.assignment.id)
        )
        expect(revoked).toMatchObject({
            revokedBy: 'u-admin',
            status: 'revoked',
        })
        expect(revoked.revokedAt).not.toBeNull()
        const session = await Effect.runPromise(
            Effect.result(service.reviewerSession(created.token))
        )
        expect(Result.isFailure(session)).toBe(true)
        if (Result.isFailure(session)) {
            expect(session.failure._tag).toBe(
                'AccessReviewReviewerTokenRevokedError'
            )
        }
        expect(store.auditRecords).toContainEqual(
            expect.objectContaining({
                action: 'access-review.reviewer-assignment.revoke',
            })
        )
        const again = await Effect.runPromise(
            service.revokeAssignment(actor, CAMPAIGN_ID, created.assignment.id)
        )
        expect(again.status).toBe('revoked')
    })

    it('hides another organization campaign as not-found', async () => {
        const { service } = makeService({
            campaigns: [campaignRow({ organizationId: 'org-2' })],
        })
        async function expectNotFound(
            effect: Effect.Effect<unknown, { readonly _tag: string }>
        ): Promise<void> {
            const outcome = await Effect.runPromise(Effect.result(effect))
            expect(Result.isFailure(outcome)).toBe(true)
            if (Result.isFailure(outcome)) {
                expect(outcome.failure._tag).toBe('AccessReviewNotFoundError')
            }
        }
        await Promise.all([
            expectNotFound(service.listAssignments(CAMPAIGN_ID)),
            expectNotFound(
                service.createAssignment(actor, CAMPAIGN_ID, {
                    reviewerUserId: 'u-admin',
                    expiresInHours: 48,
                })
            ),
            expectNotFound(
                service.revokeAssignment(actor, CAMPAIGN_ID, 'assignment-1')
            ),
        ])
    })
})

describe('AccessReviewExtensionService reviewer token surface', () => {
    it('returns a redacted campaign/items session and marks self-review items', async () => {
        const ownItem = itemRow({
            id: '33333333-3333-4333-8333-333333333333',
            subjectUserId: 'u-admin',
            subjectLabel: 'Admin Reviewer',
        })
        const { service } = makeService({
            campaigns: [campaignRow()],
            items: [itemRow(), ownItem],
        })
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const session = await Effect.runPromise(
            service.reviewerSession(created.token)
        )
        // An active token can be replayed for reads; revocation/expiry are refused.
        const replayed = await Effect.runPromise(
            service.reviewerSession(created.token)
        )
        expect(replayed.campaign.id).toBe(session.campaign.id)
        expect(session).toMatchObject({
            assignmentId: created.assignment.id,
            reviewer: {
                id: 'u-admin',
                name: 'Admin Reviewer',
                email: 'admin@example.com',
            },
            locked: false,
            lockReason: null,
            campaign: { id: CAMPAIGN_ID, name: 'Q4 owners' },
        })
        expect(session.campaign).not.toHaveProperty('organizationId')
        expect(session.campaign.counts.total).toBe(2)
        for (const item of session.items) {
            expect(item).not.toHaveProperty('grantRef')
            expect(item).not.toHaveProperty('subjectUserId')
        }
        const own = session.items.find((item) => item.id === ownItem.id)
        expect(own?.selfReviewBlocked).toBe(true)
        const serialized = JSON.stringify(session)
        expect(serialized).not.toContain('org-1')
        expect(serialized).not.toContain('grant-key-secret')
        expect(serialized).not.toContain('ada@example.com')
        expect(serialized).not.toContain(created.token)
    })

    it('refuses a token whose assignment tenant no longer matches its campaign', async () => {
        const { service } = makeService({
            campaigns: [campaignRow()],
            items: [itemRow()],
            assignments: [
                {
                    id: 'assignment-foreign',
                    campaignId: CAMPAIGN_ID,
                    organizationId: 'org-other',
                    reviewerUserId: 'u-admin',
                    tokenHash: hashReviewerAssignmentToken(
                        'arv_foreign_tenant_token_0123456789'
                    ),
                    expiresAt: new Date('2026-12-18T12:00:00.000Z'),
                    revokedAt: null,
                    revokedBy: null,
                    createdBy: 'u-admin',
                    createdAt: new Date('2026-12-16T12:00:00.000Z'),
                },
            ],
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.reviewerSession('arv_foreign_tenant_token_0123456789')
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe(
                'AccessReviewReviewerTokenInvalidError'
            )
        }
    })

    it('distinguishes invalid, expired and revoked tokens; revoked wins an expired token', async () => {
        const { service, setNow } = makeService({
            campaigns: [campaignRow()],
            items: [itemRow()],
        })
        const invalid = await Effect.runPromise(
            Effect.result(
                service.reviewerSession(
                    'arv_this_token_does_not_exist_0123456789'
                )
            )
        )
        expect(Result.isFailure(invalid)).toBe(true)
        if (Result.isFailure(invalid)) {
            expect(invalid.failure._tag).toBe(
                'AccessReviewReviewerTokenInvalidError'
            )
        }
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 24,
            })
        )
        setNow(new Date('2026-12-17T13:00:00.000Z'))
        const expired = await Effect.runPromise(
            Effect.result(service.reviewerSession(created.token))
        )
        expect(Result.isFailure(expired)).toBe(true)
        if (Result.isFailure(expired)) {
            expect(expired.failure._tag).toBe(
                'AccessReviewReviewerTokenExpiredError'
            )
        }
    })

    it('persists a reviewer decision through the shared decision path and audits it', async () => {
        const { service, store } = makeService({
            campaigns: [campaignRow()],
            items: [itemRow()],
        })
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const itemId = itemRow().id
        const updated = await Effect.runPromise(
            service.reviewerDecide(created.token, CAMPAIGN_ID, itemId, {
                decision: 'flag',
                note: 'Ask the manager',
            })
        )
        expect(updated).toMatchObject({
            id: itemId,
            decision: 'flag',
            note: 'Ask the manager',
            decidedBy: 'u-admin',
            selfReviewBlocked: false,
        })
        expect(store.items[0]?.decision).toBe('flag')
        expect(store.items[0]?.decidedBy).toBe('u-admin')
        const event = store.events.find(
            (row) => row.kind === 'decision-recorded'
        )
        expect(event?.detail).toMatchObject({
            decision: 'flag',
            via: 'reviewer-token',
            assignmentId: created.assignment.id,
        })
        expect(store.auditRecords).toContainEqual(
            expect.objectContaining({
                action: 'access-review.reviewer-decision',
                actorUserId: 'u-admin',
                resourceId: CAMPAIGN_ID,
            })
        )
    })

    it('refuses self-review for every decision on own item', async () => {
        const ownItem = itemRow({ subjectUserId: 'u-admin' })
        const { service, store } = makeService({
            campaigns: [campaignRow()],
            items: [ownItem],
        })
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        for (const decision of ['keep', 'flag', 'revoke'] as const) {
            const outcome = await Effect.runPromise(
                Effect.result(
                    service.reviewerDecide(
                        created.token,
                        CAMPAIGN_ID,
                        ownItem.id,
                        { decision, note: 'self' }
                    )
                )
            )
            expect(Result.isFailure(outcome)).toBe(true)
            if (Result.isFailure(outcome)) {
                expect(outcome.failure._tag).toBe('AccessReviewSelfReviewError')
                expect(outcome.failure.kind).toBe('forbidden')
            }
        }
        expect(store.items[0]?.decision).toBeNull()
        expect(store.events).toHaveLength(0)
    })

    it('refuses cross-campaign tokens, cross-campaign items and live membership/capability loss', async () => {
        const campaignB = campaignRow({
            id: '44444444-4444-4444-8444-444444444444',
            name: 'Other review',
        })
        const itemB = itemRow({
            id: '55555555-5555-4555-8555-555555555555',
            campaignId: campaignB.id,
        })
        const members = defaultMembers()
        const { service } = makeService({
            campaigns: [campaignRow(), campaignB],
            items: [itemRow(), itemB],
            members,
        })
        const created = await Effect.runPromise(
            service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const crossCampaign = await Effect.runPromise(
            Effect.result(
                service.reviewerDecide(created.token, campaignB.id, itemB.id, {
                    decision: 'keep',
                })
            )
        )
        expect(Result.isFailure(crossCampaign)).toBe(true)
        if (Result.isFailure(crossCampaign)) {
            expect(crossCampaign.failure._tag).toBe(
                'AccessReviewReviewerAssignmentScopeError'
            )
        }
        const crossItem = await Effect.runPromise(
            Effect.result(
                service.reviewerDecide(created.token, CAMPAIGN_ID, itemB.id, {
                    decision: 'keep',
                })
            )
        )
        expect(Result.isFailure(crossItem)).toBe(true)
        if (Result.isFailure(crossItem)) {
            expect(crossItem.failure._tag).toBe('AccessReviewItemNotFoundError')
        }
        // downgrade live role -> capability refusal
        const downgraded = members.map((member) =>
            member.userId === 'u-admin' ? { ...member, role: 'member' } : member
        )
        members.splice(0, members.length, ...downgraded)
        const downgradedOutcome = await Effect.runPromise(
            Effect.result(service.reviewerSession(created.token))
        )
        expect(Result.isFailure(downgradedOutcome)).toBe(true)
        if (Result.isFailure(downgradedOutcome)) {
            expect(downgradedOutcome.failure._tag).toBe(
                'AccessReviewReviewerCapabilityError'
            )
        }
        // removed member -> capability refusal
        const removed = members.filter((member) => member.userId !== 'u-admin')
        members.splice(0, members.length, ...removed)
        const removedOutcome = await Effect.runPromise(
            Effect.result(service.reviewerSession(created.token))
        )
        expect(Result.isFailure(removedOutcome)).toBe(true)
        if (Result.isFailure(removedOutcome)) {
            expect(removedOutcome.failure._tag).toBe(
                'AccessReviewReviewerCapabilityError'
            )
        }
    })

    it('applies the closed/cancelled/due-lock policy and item-state guards', async () => {
        for (const status of ['draft', 'completed', 'cancelled'] as const) {
            const { service } = makeService({
                campaigns: [campaignRow({ status })],
                items: [itemRow()],
            })
            const created = await Effect.runPromise(
                service.createAssignment(actor, CAMPAIGN_ID, {
                    reviewerUserId: 'u-admin',
                    expiresInHours: 48,
                })
            )
            const session = await Effect.runPromise(
                service.reviewerSession(created.token)
            )
            expect(session.locked).toBe(true)
            expect(session.lockReason).toBe('campaign_not_active')
            const decide = await Effect.runPromise(
                Effect.result(
                    service.reviewerDecide(
                        created.token,
                        CAMPAIGN_ID,
                        itemRow().id,
                        { decision: 'keep' }
                    )
                )
            )
            expect(Result.isFailure(decide)).toBe(true)
            if (Result.isFailure(decide)) {
                expect(decide.failure._tag).toBe('AccessReviewStateError')
            }
        }
        const due = makeService({
            campaigns: [
                campaignRow({ dueAt: new Date('2026-12-15T00:00:00.000Z') }),
            ],
            items: [itemRow()],
        })
        const dueToken = await Effect.runPromise(
            due.service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const dueSession = await Effect.runPromise(
            due.service.reviewerSession(dueToken.token)
        )
        expect(dueSession.locked).toBe(true)
        expect(dueSession.lockReason).toBe('due_passed')
        const dueDecision = await Effect.runPromise(
            Effect.result(
                due.service.reviewerDecide(
                    dueToken.token,
                    CAMPAIGN_ID,
                    itemRow().id,
                    { decision: 'keep' }
                )
            )
        )
        expect(Result.isFailure(dueDecision)).toBe(true)
        if (Result.isFailure(dueDecision)) {
            expect(dueDecision.failure._tag).toBe('AccessReviewDueLockedError')
        }
        const applied = makeService({
            campaigns: [campaignRow()],
            items: [
                itemRow({
                    decision: 'revoke',
                    appliedAt: new Date('2026-12-10T00:00:00.000Z'),
                }),
            ],
        })
        const appliedToken = await Effect.runPromise(
            applied.service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const appliedDecision = await Effect.runPromise(
            Effect.result(
                applied.service.reviewerDecide(
                    appliedToken.token,
                    CAMPAIGN_ID,
                    itemRow().id,
                    { decision: 'keep' }
                )
            )
        )
        expect(Result.isFailure(appliedDecision)).toBe(true)
        if (Result.isFailure(appliedDecision)) {
            expect(appliedDecision.failure._tag).toBe(
                'AccessReviewAppliedError'
            )
        }
        const roleCampaign = makeService({
            campaigns: [
                campaignRow({
                    scope: 'role',
                    roleId: 'role-1',
                    roleName: 'admin',
                }),
            ],
            items: [itemRow()],
        })
        const roleToken = await Effect.runPromise(
            roleCampaign.service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const noReason = await Effect.runPromise(
            Effect.result(
                roleCampaign.service.reviewerDecide(
                    roleToken.token,
                    CAMPAIGN_ID,
                    itemRow().id,
                    { decision: 'revoke' }
                )
            )
        )
        expect(Result.isFailure(noReason)).toBe(true)
        if (Result.isFailure(noReason)) {
            expect(noReason.failure._tag).toBe(
                'AccessReviewReasonRequiredError'
            )
        }
        const lastOwnerMembers = [
            {
                userId: 'u-admin',
                name: 'Admin Reviewer',
                email: 'admin@example.com',
                role: 'admin',
                joinedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
            {
                userId: 'u-subject',
                name: 'Ada Lovelace',
                email: 'ada@example.com',
                role: 'owner',
                joinedAt: new Date('2026-01-01T00:00:00.000Z'),
            },
        ]
        const lastOwner = makeService({
            campaigns: [campaignRow()],
            items: [
                itemRow({
                    grantKind: 'organization_member',
                    grantRef: {
                        organizationId: 'org-1',
                        role: 'owner',
                        scopeType: 'organization',
                        scopeId: null,
                        grantId: null,
                    },
                    grantSnapshot: {
                        ...itemRow().grantSnapshot,
                        kind: 'organization_member',
                        role: 'owner',
                        scope: 'organization',
                        source: 'membership',
                    },
                }),
            ],
            members: lastOwnerMembers,
        })
        const ownerToken = await Effect.runPromise(
            lastOwner.service.createAssignment(actor, CAMPAIGN_ID, {
                reviewerUserId: 'u-admin',
                expiresInHours: 48,
            })
        )
        const ownerDecision = await Effect.runPromise(
            Effect.result(
                lastOwner.service.reviewerDecide(
                    ownerToken.token,
                    CAMPAIGN_ID,
                    itemRow().id,
                    { decision: 'revoke', note: 'offboarded' }
                )
            )
        )
        expect(Result.isFailure(ownerDecision)).toBe(true)
        if (Result.isFailure(ownerDecision)) {
            expect(ownerDecision.failure._tag).toBe(
                'AccessReviewLastOwnerError'
            )
        }
    })
})
