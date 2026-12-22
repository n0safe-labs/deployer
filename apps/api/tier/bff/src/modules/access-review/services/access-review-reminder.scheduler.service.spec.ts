import { Effect, Result } from 'effect'
import { describe, expect, it, vi } from 'vitest'

import { provideTo } from '@n0safe-labs/effect-core'

import { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'
import { PlatformAuditRepository } from '@/modules/platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '@/modules/platform-audit/services/platform-audit.service'

import {
    AccessReviewMailPort,
    type AccessReviewMailMessage,
    type AccessReviewMailPortShape,
} from '../access-review.ports'
import { AccessReviewExtensionRepository } from '../repositories/access-review-extension.repository'
import { AccessReviewRepository } from '../repositories/access-review.repository'

import {
    campaignRow,
    itemRow,
    makeExtensionStore,
    type ExtensionStoreOptions,
} from './access-review-extension.test-fakes'
import { AccessReviewReminderScheduler } from './access-review-reminder.scheduler'
import { AccessReviewService } from './access-review.service'

const CAMPAIGN_ID = '11111111-1111-4111-8111-111111111111'
const START = new Date('2026-12-16T12:00:00.000Z')
const HOUR = 60 * 60 * 1000

function enabledSettings(cadenceHours = 24, maxRemindersPerCampaign = 2) {
    return {
        id: 'settings-1',
        organizationId: 'org-1',
        enabled: true,
        cadenceHours,
        maxRemindersPerCampaign,
        updatedBy: 'u-admin',
        createdAt: START,
        updatedAt: START,
    }
}

function fakeMailPort(
    result:
        | { readonly delivered: true }
        | {
              readonly delivered: false
              readonly dependency: string
              readonly reason: string
          } = { delivered: true }
) {
    const send = vi.fn((_input: AccessReviewMailMessage) =>
        Effect.succeed(result)
    )
    return {
        send,
        port: { send } as AccessReviewMailPortShape,
    }
}

function makeScheduler(
    options: ExtensionStoreOptions & {
        readonly now?: () => Date
        readonly mail?: AccessReviewMailPortShape | null
        readonly leaseOwner?: string
    }
) {
    const store = makeExtensionStore({
        ...options,
        now: options.now,
    })
    const scheduler = provideTo(
        new AccessReviewReminderScheduler.live({
            now: options.now ?? (() => START),
            leaseOwner: options.leaseOwner ?? 'replica-a',
        }),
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
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(
                    AccessReviewMailPort,
                    options.mail ?? {
                        send: () => Effect.succeed({ delivered: true }),
                    }
                )
            )
    )
    return { scheduler, store }
}

function makeSchedulerWithoutMail(
    options: ExtensionStoreOptions & { readonly now?: () => Date }
) {
    const store = makeExtensionStore({ ...options, now: options.now })
    const scheduler = provideTo(
        new AccessReviewReminderScheduler.live({
            now: options.now ?? (() => START),
            leaseOwner: 'replica-a',
        }),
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
    return { scheduler, store }
}

describe('AccessReviewReminderScheduler cadence and dedupe', () => {
    it('sends one redacted reminder, dedupes inside cadence and respects max per campaign', async () => {
        let now = START
        const mail = fakeMailPort()
        const { scheduler, store } = makeScheduler({
            campaigns: [
                campaignRow({
                    reviewerUserIds: ['u-admin', 'u-owner', 'u-member'],
                }),
            ],
            items: [itemRow()],
            settings: enabledSettings(24, 2),
            now: () => now,
            mail: mail.port,
        })
        const first = await Effect.runPromise(scheduler.tick())
        expect(first).toEqual([
            {
                campaignId: CAMPAIGN_ID,
                reminderId: 'reminder-1',
                status: 'sent',
                dependency: null,
            },
        ])
        expect(mail.send).toHaveBeenCalledTimes(1)
        const sent = mail.send.mock.calls[0]?.[0]
        expect(sent?.to).toEqual(['admin@example.com', 'owner@example.com'])
        expect(sent?.subject).toContain('Q4 owners')
        expect(sent?.text).toContain('Q4 owners')
        expect(sent?.text).toContain(CAMPAIGN_ID)
        expect(sent?.text).toContain('2026-12-20T00:00:00.000Z')
        expect(sent?.text).toContain('Items: 1 total')
        expect(sent?.text).toContain(`/access/reviewer?review=${CAMPAIGN_ID}`)
        // Payload redaction: no subject identity, email, grant key or role snapshot.
        expect(sent?.text).not.toContain('Ada Lovelace')
        expect(sent?.text).not.toContain('ada@example.com')
        expect(sent?.text).not.toContain('grant-key-secret')
        expect(sent?.text).not.toContain('@example.com')
        expect(store.reminders[0]).toMatchObject({
            status: 'sent',
            dependency: null,
            requestedBy: 'system:access-review-reminder-scheduler',
        })
        expect(store.states.get(CAMPAIGN_ID)).toMatchObject({
            sentCount: 1,
            attemptCount: 1,
            lastStatus: 'sent',
            leaseOwner: null,
            leaseExpiresAt: null,
        })
        expect(store.auditRecords).toContainEqual(
            expect.objectContaining({
                action: 'access-review.reminder.sent',
                resourceId: CAMPAIGN_ID,
            })
        )
        expect(store.events).toHaveLength(0)

        // Same instant -> cadence window blocks a duplicate.
        expect(await Effect.runPromise(scheduler.tick())).toEqual([])
        now = new Date(START.getTime() + 23 * HOUR)
        expect(await Effect.runPromise(scheduler.tick())).toEqual([])
        expect(mail.send).toHaveBeenCalledTimes(1)

        // Cadence elapsed -> second and final allowed reminder.
        now = new Date(START.getTime() + 24 * HOUR)
        const second = await Effect.runPromise(scheduler.tick())
        expect(second[0]?.status).toBe('sent')
        expect(mail.send).toHaveBeenCalledTimes(2)
        expect(store.states.get(CAMPAIGN_ID)).toMatchObject({
            sentCount: 2,
            attemptCount: 2,
        })

        // Max reminders reached -> never sends again.
        now = new Date(START.getTime() + 72 * HOUR)
        expect(await Effect.runPromise(scheduler.tick())).toEqual([])
        expect(mail.send).toHaveBeenCalledTimes(2)
    })

    it('does nothing when settings are absent or disabled', async () => {
        const mail = fakeMailPort()
        const absent = makeScheduler({
            campaigns: [campaignRow()],
            items: [itemRow()],
            now: () => START,
            mail: mail.port,
        })
        expect(await Effect.runPromise(absent.scheduler.tick())).toEqual([])
        const disabled = makeScheduler({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: { ...enabledSettings(), enabled: false },
            now: () => START,
            mail: mail.port,
        })
        expect(await Effect.runPromise(disabled.scheduler.tick())).toEqual([])
        expect(mail.send).not.toHaveBeenCalled()
    })

    it('honours an unexpired lease and reclaims after lease expiry', async () => {
        let now = START
        const mail = fakeMailPort()
        const { scheduler, store } = makeScheduler({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: enabledSettings(),
            states: [
                {
                    campaignId: CAMPAIGN_ID,
                    organizationId: 'org-1',
                    lastAttemptAt: null,
                    lastSentAt: null,
                    lastStatus: null,
                    lastDependency: null,
                    attemptCount: 0,
                    sentCount: 0,
                    leaseOwner: 'replica-b',
                    leaseExpiresAt: new Date(START.getTime() + 5 * 60_000),
                    updatedAt: START,
                },
            ],
            now: () => now,
            mail: mail.port,
            leaseOwner: 'replica-a',
        })
        expect(await Effect.runPromise(scheduler.tick())).toEqual([])
        expect(mail.send).not.toHaveBeenCalled()
        now = new Date(START.getTime() + 5 * 60_000 + 1)
        const outcome = await Effect.runPromise(scheduler.tick())
        expect(outcome[0]?.status).toBe('sent')
        expect(store.states.get(CAMPAIGN_ID)?.leaseOwner).toBeNull()
        expect(store.states.get(CAMPAIGN_ID)?.sentCount).toBe(1)
    })

    it('serialises concurrent replicas through the transactional claim', async () => {
        const mail = fakeMailPort()
        const store = makeExtensionStore({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: enabledSettings(),
        })
        const makeReplica = (owner: string) =>
            provideTo(
                new AccessReviewReminderScheduler.live({
                    now: () => START,
                    leaseOwner: owner,
                }),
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
                        Effect.provideService(
                            IdentityReadsPort,
                            store.identity
                        ),
                        Effect.provideService(
                            PlatformAuditService,
                            store.audit
                        ),
                        Effect.provideService(
                            PlatformAuditRepository,
                            store.platformAuditRepository
                        ),
                        Effect.provideService(DatabasePort, {} as never),
                        Effect.provideService(AccessReviewMailPort, mail.port)
                    )
            )
        const [first, second] = await Promise.all([
            Effect.runPromise(makeReplica('replica-a').tick()),
            Effect.runPromise(makeReplica('replica-b').tick()),
        ])
        expect(first.length + second.length).toBe(1)
        expect(mail.send).toHaveBeenCalledTimes(1)
        expect(store.reminders).toHaveLength(1)
    })
})

describe('AccessReviewReminderScheduler refusals', () => {
    it('persists a refused row on provider failure and retries next cadence', async () => {
        let now = START
        let result:
            | { readonly delivered: true }
            | {
                  readonly delivered: false
                  readonly dependency: string
                  readonly reason: string
              } = {
            delivered: false,
            dependency: 'smtp_delivery_failed',
            reason: 'smtp_delivery_failed: connection refused. Notify reviewers manually (mail client) and record the reminder manually.',
        }
        const send = vi.fn((_input: AccessReviewMailMessage) =>
            Effect.succeed(result)
        )
        const { scheduler, store } = makeScheduler({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: enabledSettings(24, 5),
            now: () => now,
            mail: { send },
        })
        const first = await Effect.runPromise(scheduler.tick())
        expect(first[0]).toMatchObject({
            status: 'refused',
            dependency: 'smtp_delivery_failed',
        })
        expect(store.reminders[0]).toMatchObject({
            status: 'refused',
            dependency: 'smtp_delivery_failed',
        })
        expect(store.states.get(CAMPAIGN_ID)).toMatchObject({
            lastStatus: 'refused',
            sentCount: 0,
            attemptCount: 1,
        })
        // No immediate retry inside cadence.
        expect(await Effect.runPromise(scheduler.tick())).toEqual([])
        now = new Date(START.getTime() + 24 * HOUR)
        result = { delivered: true }
        const retry = await Effect.runPromise(scheduler.tick())
        expect(retry[0]?.status).toBe('sent')
        expect(send).toHaveBeenCalledTimes(2)
        expect(store.states.get(CAMPAIGN_ID)).toMatchObject({
            sentCount: 1,
            attemptCount: 2,
        })
    })

    it('persists smtp_not_configured refusal naming the dependency', async () => {
        const mail = {
            send: vi.fn(() =>
                Effect.succeed({
                    delivered: false as const,
                    dependency: 'smtp_not_configured',
                    reason: 'smtp_not_configured: SMTP is not_configured: SMTP_HOST is not set. Notify reviewers manually (mail client) and record the reminder manually.',
                })
            ),
        }
        const { scheduler, store } = makeScheduler({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: enabledSettings(),
            now: () => START,
            mail,
        })
        const outcome = await Effect.runPromise(scheduler.tick())
        expect(outcome[0]).toMatchObject({
            status: 'refused',
            dependency: 'smtp_not_configured',
        })
        expect(store.reminders[0]?.status).toBe('refused')
        expect(store.reminders[0]?.dependency).toBe('smtp_not_configured')
        expect(store.states.get(CAMPAIGN_ID)?.lastStatus).toBe('refused')
    })

    it('persists mail_transport_missing when no mail port is wired', async () => {
        const { scheduler, store } = makeSchedulerWithoutMail({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: enabledSettings(),
            now: () => START,
        })
        const outcome = await Effect.runPromise(scheduler.tick())
        expect(outcome[0]).toMatchObject({
            status: 'refused',
            dependency: 'mail_transport_missing',
        })
        expect(store.reminders[0]).toMatchObject({
            status: 'refused',
            dependency: 'mail_transport_missing',
        })
        expect(store.reminders[0]?.reason).toContain('no mail transport')
    })

    it('persists refused when the identity directory read fails and continues later', async () => {
        const mail = fakeMailPort()
        const { scheduler, store } = makeScheduler({
            campaigns: [campaignRow()],
            items: [itemRow()],
            settings: enabledSettings(),
            now: () => START,
            mail: mail.port,
        })
        store.identity.effect.organization.members.list = vi.fn(() =>
            Effect.fail(new Error('identity down'))
        )
        const outcome = await Effect.runPromise(scheduler.tick())
        expect(outcome[0]).toMatchObject({
            status: 'refused',
            dependency: 'identity_unavailable',
        })
        expect(store.reminders[0]?.status).toBe('refused')
        expect(mail.send).not.toHaveBeenCalled()
    })
})

describe('AccessReviewService manual remind mail delivery', () => {
    function makeManual(
        options: ExtensionStoreOptions & {
            readonly mail?: AccessReviewMailPortShape
        }
    ) {
        const store = makeExtensionStore(options)
        const service = provideTo(new AccessReviewService.live(), (effect) =>
            effect.pipe(
                Effect.provideService(
                    AccessReviewRepository,
                    store.accessRepository
                ),
                Effect.provideService(
                    AccessReviewExtensionRepository,
                    store.extensionRepository
                ),
                Effect.provideService(IdentityReadsPort, store.identity),
                Effect.provideService(PlatformAuditService, store.audit),
                Effect.provideService(
                    PlatformAuditRepository,
                    store.platformAuditRepository
                ),
                Effect.provideService(DatabasePort, {} as never),
                Effect.provideService(
                    AccessReviewMailPort,
                    options.mail ?? {
                        send: () => Effect.succeed({ delivered: true }),
                    }
                )
            )
        )
        return { service, store }
    }

    it('delivers real mail through the port, persists sent and touches state', async () => {
        const mail = fakeMailPort()
        const { service, store } = makeManual({
            campaigns: [
                campaignRow({
                    reviewerUserIds: ['u-admin', 'u-owner', 'u-member'],
                }),
            ],
            items: [itemRow()],
            mail: mail.port,
        })
        const reminder = await Effect.runPromise(
            service.remind(
                { id: 'u-admin', label: 'Admin Reviewer' },
                CAMPAIGN_ID,
                { message: 'Please finish' }
            )
        )
        expect(reminder).toMatchObject({
            campaignId: CAMPAIGN_ID,
            requestedBy: 'u-admin',
            status: 'sent',
            dependency: null,
        })
        expect(reminder.reason).toContain('2')
        expect(mail.send).toHaveBeenCalledTimes(1)
        const message = mail.send.mock.calls[0]?.[0]
        expect(message?.to).toEqual(['admin@example.com', 'owner@example.com'])
        expect(message?.text).toContain('Q4 owners')
        expect(message?.text).not.toContain('Ada Lovelace')
        expect(message?.text).not.toContain('ada@example.com')
        expect(message?.text).not.toContain('grant-key-secret')
        expect(message?.text).not.toContain('Please finish')
        expect(store.reminders).toHaveLength(1)
        expect(store.reminders[0]?.status).toBe('sent')
        expect(store.states.get(CAMPAIGN_ID)).toMatchObject({
            lastStatus: 'sent',
            sentCount: 1,
            attemptCount: 1,
        })
    })

    it('persists refused and fails typed on provider refusal, touching state', async () => {
        const mail = fakeMailPort({
            delivered: false,
            dependency: 'smtp_delivery_failed',
            reason: 'smtp_delivery_failed: mailbox unavailable. Notify reviewers manually (mail client) and record the reminder manually.',
        })
        const { service, store } = makeManual({
            campaigns: [campaignRow()],
            items: [itemRow()],
            mail: mail.port,
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.remind(
                    { id: 'u-admin', label: 'Admin Reviewer' },
                    CAMPAIGN_ID,
                    {}
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe(
                'AccessReviewReminderUnavailableError'
            )
            if (
                outcome.failure._tag === 'AccessReviewReminderUnavailableError'
            ) {
                expect(outcome.failure.dependency).toBe('smtp_delivery_failed')
                expect(outcome.failure.reminderId).toBe('reminder-1')
                expect(outcome.failure.reason).toContain('smtp_delivery_failed')
            }
        }
        expect(store.reminders[0]).toMatchObject({
            status: 'refused',
            dependency: 'smtp_delivery_failed',
        })
        expect(store.states.get(CAMPAIGN_ID)).toMatchObject({
            lastStatus: 'refused',
            sentCount: 0,
            attemptCount: 1,
        })
    })

    it('refuses with no_reviewer_recipients when no capable named reviewer has email', async () => {
        const mail = fakeMailPort()
        const { service, store } = makeManual({
            campaigns: [campaignRow({ reviewerUserIds: ['u-admin'] })],
            items: [itemRow()],
            members: [
                {
                    userId: 'u-admin',
                    name: 'Admin Reviewer',
                    email: '',
                    role: 'admin',
                    joinedAt: new Date('2026-01-01T00:00:00.000Z'),
                },
            ],
            mail: mail.port,
        })
        const outcome = await Effect.runPromise(
            Effect.result(
                service.remind(
                    { id: 'u-admin', label: 'Admin Reviewer' },
                    CAMPAIGN_ID,
                    {}
                )
            )
        )
        expect(Result.isFailure(outcome)).toBe(true)
        if (Result.isFailure(outcome)) {
            expect(outcome.failure._tag).toBe(
                'AccessReviewReminderUnavailableError'
            )
            if (
                outcome.failure._tag === 'AccessReviewReminderUnavailableError'
            ) {
                expect(outcome.failure.dependency).toBe(
                    'no_reviewer_recipients'
                )
            }
        }
        expect(mail.send).not.toHaveBeenCalled()
        expect(store.reminders[0]?.status).toBe('refused')
    })
})
