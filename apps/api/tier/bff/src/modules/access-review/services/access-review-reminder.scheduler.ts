import { Context, Effect, Option, Schedule } from 'effect'

import type { ServiceLifecycleShape } from '@deployer/nest-effect'
import type { AccessReviewCampaignRow } from '@deployer/schema/global/identity/access-review'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'

import { IdentityReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import { countsOf, toCampaign } from '../access-review.mapper'
import {
    AccessReviewMailPort,
    REMINDER_MANUAL_PATH,
    REMINDER_NO_RECIPIENTS_DEPENDENCY,
    REMINDER_SYSTEM_ACTOR,
} from '../access-review.ports'
import {
    AccessReviewExtensionRepository,
    type ReminderCandidate,
} from '../repositories/access-review-extension.repository'
import { AccessReviewRepository } from '../repositories/access-review.repository'

import {
    buildAccessReviewReminderEmail,
    reminderRecipientsOf,
} from './access-review-extension.rules'
import {
    REMINDER_MAIL_TRANSPORT_DEPENDENCY,
    REMINDER_MAIL_TRANSPORT_REASON,
} from './access-review.rules'
import { readReviewerDirectory } from './access-review.service'

/** How often the BFF scans for due access-review reminders. */
export const ACCESS_REVIEW_REMINDER_SCHEDULER_TICK_MS = 60_000
export const ACCESS_REVIEW_REMINDER_SCHEDULER_BATCH_SIZE = 50
export const ACCESS_REVIEW_REMINDER_LEASE_MS = 5 * 60_000

export type AccessReviewReminderSchedulerOptions = {
    /** Injected so a spec controls "now". */
    readonly now?: () => Date
    readonly tickMs?: number
    readonly batchSize?: number
    readonly leaseMs?: number
    readonly leaseOwner?: string
}

export type AccessReviewReminderDueOutcome = {
    readonly campaignId: string
    readonly reminderId: string
    readonly status: 'sent' | 'refused'
    readonly dependency: string | null
}

export type AccessReviewReminderSchedulerRequirements =
    | AccessReviewExtensionRepository
    | AccessReviewRepository
    | IdentityReadsPort
    | PlatformAuditService
    | PlatformAuditRepository
    | DatabasePort

export type AccessReviewReminderSchedulerShape =
    ServiceLifecycleShape<AccessReviewReminderSchedulerRequirements> & {
        readonly tick: () => Effect.Effect<
            readonly AccessReviewReminderDueOutcome[],
            never,
            AccessReviewReminderSchedulerRequirements
        >
    }

function boundedError(error: unknown): string {
    if (error instanceof Error && error.message.trim() !== '') {
        return error.message.trim().slice(0, 300)
    }
    return String(error).slice(0, 300)
}

/**
 * Background access-review reminder processor.
 *
 * Each tick lists active campaigns whose organization enabled reminders and
 * whose cadence window / max-reminder cap allow another attempt, claims a
 * campaign lease transactionally and sends the redacted reminder through the
 * feature-local mail port (SMTP live, fake in specs). Every attempt is persisted
 * in `access_review_reminder` and `access_review_reminder_state`; a refusal
 * names its dependency and retries after the next cadence window.
 */
export class AccessReviewReminderScheduler extends Context.Service<
    AccessReviewReminderScheduler,
    AccessReviewReminderSchedulerShape
>()('bff/AccessReviewReminderScheduler') {
    static readonly live = class AccessReviewReminderSchedulerImpl implements AccessReviewReminderSchedulerShape {
        constructor(
            private readonly options: AccessReviewReminderSchedulerOptions = {}
        ) {}

        private now(): Date {
            return this.options.now?.() ?? new Date()
        }

        private tickMs(): number {
            return Math.max(
                1_000,
                Math.trunc(
                    this.options.tickMs ??
                        ACCESS_REVIEW_REMINDER_SCHEDULER_TICK_MS
                )
            )
        }

        private batchSize(): number {
            return Math.max(
                1,
                Math.trunc(
                    this.options.batchSize ??
                        ACCESS_REVIEW_REMINDER_SCHEDULER_BATCH_SIZE
                )
            )
        }

        private leaseMs(): number {
            return Math.max(
                1_000,
                Math.trunc(
                    this.options.leaseMs ?? ACCESS_REVIEW_REMINDER_LEASE_MS
                )
            )
        }

        private leaseOwner(): string {
            return (
                this.options.leaseOwner ??
                `bff:${String(process.pid)}:${Math.random().toString(36).slice(2)}`
            )
        }

        run(): Effect.Effect<
            void,
            never,
            AccessReviewReminderSchedulerRequirements
        > {
            return Effect.repeat(
                Effect.suspend(() => this.tick()).pipe(
                    Effect.catchCause((cause) =>
                        Effect.logWarning(
                            `Access review reminder scheduler tick failed: ${String(cause)}`
                        )
                    )
                ),
                Schedule.spaced(this.tickMs())
            ).pipe(Effect.asVoid)
        }

        tick(): ReturnType<AccessReviewReminderSchedulerShape['tick']> {
            return Effect.gen({ self: this }, function* () {
                const extension = yield* AccessReviewExtensionRepository
                const at = this.now()
                const rows = yield* extension
                    .listDueReminderCandidates({
                        now: at,
                        limit: this.batchSize(),
                    })
                    .pipe(
                        Effect.catchCause((cause) =>
                            Effect.logWarning(
                                `Access review reminder due scan failed: ${String(cause)}`
                            ).pipe(
                                Effect.as([] as readonly ReminderCandidate[])
                            )
                        )
                    )
                const outcomes: AccessReviewReminderDueOutcome[] = []
                for (const candidate of rows) {
                    const result = yield* Effect.result(
                        this.processCandidate(
                            candidate.campaign,
                            candidate.campaign.organizationId,
                            at
                        )
                    )
                    if (result._tag === 'Failure') {
                        yield* Effect.logWarning(
                            `Access review reminder for campaign ${candidate.campaign.id} failed: ${boundedError(result.failure)}`
                        )
                        continue
                    }
                    if (result.success !== null) outcomes.push(result.success)
                }
                return outcomes
            })
        }

        private processCandidate(
            campaign: AccessReviewCampaignRow,
            organizationId: string,
            now: Date
        ): Effect.Effect<
            AccessReviewReminderDueOutcome | null,
            unknown,
            AccessReviewReminderSchedulerRequirements
        > {
            return Effect.gen({ self: this }, function* () {
                const extension = yield* AccessReviewExtensionRepository
                const accessRepository = yield* AccessReviewRepository
                const audit = yield* PlatformAuditService
                const leaseOwner = this.leaseOwner()
                const claimed = yield* extension.claimReminderLease({
                    campaignId: campaign.id,
                    organizationId,
                    leaseOwner,
                    now,
                    leaseExpiresAt: new Date(now.getTime() + this.leaseMs()),
                })
                if (claimed === null) return null

                const directoryResult = yield* Effect.result(
                    readReviewerDirectory(campaign.organizationId)
                )
                let delivery:
                    | {
                          readonly delivered: true
                      }
                    | {
                          readonly delivered: false
                          readonly dependency: string
                          readonly reason: string
                      }
                let recipientCount = 0
                if (directoryResult._tag === 'Failure') {
                    const dependency = 'identity_unavailable'
                    delivery = {
                        delivered: false,
                        dependency,
                        reason: `${dependency}: Could not read the organization reviewer directory (${boundedError(directoryResult.failure)}). ${REMINDER_MANUAL_PATH}`,
                    }
                } else {
                    const recipients = reminderRecipientsOf(
                        campaign.reviewerUserIds,
                        directoryResult.success
                    )
                    recipientCount = recipients.length
                    if (recipients.length === 0) {
                        delivery = {
                            delivered: false,
                            dependency: REMINDER_NO_RECIPIENTS_DEPENDENCY,
                            reason: `${REMINDER_NO_RECIPIENTS_DEPENDENCY}: no live capable named reviewer has a valid email address. ${REMINDER_MANUAL_PATH}`,
                        }
                    } else {
                        const items = yield* accessRepository.findItems(
                            campaign.id
                        )
                        const counts = countsOf(items)
                        const payload = buildAccessReviewReminderEmail({
                            campaign: toCampaign(campaign, counts, now),
                            counts,
                        })
                        const mailOption =
                            yield* Effect.serviceOption(AccessReviewMailPort)
                        if (Option.isNone(mailOption)) {
                            delivery = {
                                delivered: false,
                                dependency: REMINDER_MAIL_TRANSPORT_DEPENDENCY,
                                reason: REMINDER_MAIL_TRANSPORT_REASON,
                            }
                        } else {
                            delivery = yield* mailOption.value.send({
                                to: recipients,
                                subject: payload.subject,
                                text: payload.text,
                            })
                        }
                    }
                }

                const status = delivery.delivered ? 'sent' : 'refused'
                const dependency = delivery.delivered
                    ? null
                    : delivery.dependency
                const reason = delivery.delivered
                    ? `Reminder delivered to ${String(recipientCount)} reviewer(s).`
                    : delivery.reason
                const recorded = yield* extension.recordReminderAttempt({
                    campaignId: campaign.id,
                    organizationId: campaign.organizationId,
                    leaseOwner,
                    now,
                    status,
                    dependency,
                    reason,
                    requestedBy: REMINDER_SYSTEM_ACTOR,
                })
                yield* audit.recordQuietly({
                    actorUserId: null,
                    actorLabel: REMINDER_SYSTEM_ACTOR,
                    action:
                        status === 'sent'
                            ? 'access-review.reminder.sent'
                            : 'access-review.reminder.refused',
                    resourceType: 'access_review',
                    resourceId: campaign.id,
                    summary:
                        status === 'sent'
                            ? `Sent access review reminder for '${campaign.name}' to ${String(recipientCount)} reviewer(s).`
                            : `Access review reminder for '${campaign.name}' was refused (${dependency ?? 'unknown_dependency'}).`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/access/review-reminders/due',
                        200,
                        ['status', 'dependency']
                    ),
                    occurredAt: now,
                })
                return {
                    campaignId: campaign.id,
                    reminderId: recorded.reminder.id,
                    status,
                    dependency,
                } satisfies AccessReviewReminderDueOutcome
            })
        }
    }
}
