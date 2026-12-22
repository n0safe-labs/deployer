import { Context, Effect, Option } from 'effect'

import type {
    StatusPageAdminSubscriber,
    StatusPageAdminSubscriberDetail,
    StatusPageAdminSubscriberSuppressInput,
    StatusPageAdminSubscribersList,
    StatusPageAdminSubscribersListQuery,
} from '@deployer/bff-contracts/modules/status-page-admin/status-page-admin'
import type { DatabasePort } from '@deployer/shared/core/modules/database/storage'
import { currentOrganizationId } from '@deployer/shared/core/modules/tenant/tenant-context'

import { ProjectReadsPort } from '@/clients/service-clients.clients.port'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    StatusPageAdminDeliveryUnavailableError,
    StatusPageAdminInvalidInputError,
    StatusPageAdminInvalidStateError,
    StatusPageAdminSubscriberNotFoundError,
    StatusPageAdminSubscriberSuppressedError,
} from '../status-page-admin.errors'
import {
    StatusPageAdminStorePort,
    type StatusPageAdminChannel,
    type StatusPageAdminDeliveryRecord,
    type StatusPageAdminPageRecord,
    type StatusPageAdminSubscriberRecord,
    type StatusPageAdminSuppressionRecord,
} from '../status-page-admin.port'
import {
    STATUS_PAGE_ADMIN_QUERY_MAX,
    STATUS_PAGE_ADMIN_REASON_MAX,
    STATUS_PAGE_ADMIN_SMTP_DEPENDENCY,
    STATUS_PAGE_ADMIN_SMTP_MANUAL_PATH,
    STATUS_PAGE_ADMIN_SUPPRESSION_MANUAL_PATH,
    adminErrorReasonOf,
    maskSubscriberAddress,
    sanitizeAdminErrorReason,
    subscriberAddressHash,
} from '../status-page-admin.rules'
import { StatusPageRootNotFoundError } from '../status-page.errors'
import { StatusPageEmailPort } from '../status-page.port'
import {
    generateSubscriptionToken,
    hashSubscriptionToken,
    SUBSCRIPTION_CONFIRM_TTL_MS,
} from '../status-page.tokens'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

const LIMIT_MAX = 100
const OFFSET_MAX = 1_000_000

export type StatusPageAdminActor = {
    readonly userId: string
    readonly label: string
}

export type StatusPageAdminServiceShape = {
    readonly listSubscribers: (
        input: StatusPageAdminSubscribersListQuery
    ) => Effect.Effect<
        StatusPageAdminSubscribersList,
        unknown,
        ProjectReadsPort | StatusPageAdminStorePort | DatabasePort
    >
    readonly getSubscriber: (
        rootId: string,
        subscriberId: string
    ) => Effect.Effect<
        StatusPageAdminSubscriberDetail,
        unknown,
        ProjectReadsPort | StatusPageAdminStorePort | DatabasePort
    >
    readonly verifySubscriber: (
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ) => Effect.Effect<
        StatusPageAdminSubscriber,
        unknown,
        | ProjectReadsPort
        | StatusPageAdminStorePort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly removeSubscriber: (
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ) => Effect.Effect<
        StatusPageAdminSubscriber,
        unknown,
        | ProjectReadsPort
        | StatusPageAdminStorePort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly resendConfirmation: (
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ) => Effect.Effect<
        StatusPageAdminSubscriber,
        unknown,
        | ProjectReadsPort
        | StatusPageAdminStorePort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly suppressSubscriber: (
        rootId: string,
        subscriberId: string,
        input: Pick<StatusPageAdminSubscriberSuppressInput, 'reason'>,
        actor: StatusPageAdminActor
    ) => Effect.Effect<
        StatusPageAdminSubscriber,
        unknown,
        | ProjectReadsPort
        | StatusPageAdminStorePort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly unsuppressSubscriber: (
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ) => Effect.Effect<
        StatusPageAdminSubscriber,
        unknown,
        | ProjectReadsPort
        | StatusPageAdminStorePort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

const iso = (value: Date | null): string | null =>
    value === null ? null : value.toISOString()

type ResolvedPage = {
    readonly page: StatusPageAdminPageRecord
    readonly subscriber: StatusPageAdminSubscriberRecord
    readonly suppression: StatusPageAdminSuppressionRecord | null
}

class StatusPageAdminServiceImpl implements StatusPageAdminServiceShape {
    constructor(private readonly now: () => number = Date.now) {}

    private maskedView(
        record: StatusPageAdminSubscriberRecord,
        suppression: StatusPageAdminSuppressionRecord | null
    ): StatusPageAdminSubscriber {
        return {
            id: record.id,
            statusPageId: record.statusPageId,
            channel: record.channel,
            maskedAddress: maskSubscriberAddress(
                record.channel,
                record.address
            ),
            addressHash: subscriberAddressHash(record.channel, record.address),
            status: record.status,
            suppression:
                suppression === null
                    ? {
                          suppressed: false,
                          reason: null,
                          createdBy: null,
                          createdAt: null,
                          updatedAt: null,
                      }
                    : {
                          suppressed: true,
                          reason: suppression.reason,
                          createdBy: suppression.createdBy,
                          createdAt: suppression.createdAt.toISOString(),
                          updatedAt: suppression.updatedAt.toISOString(),
                      },
            confirmExpiresAt: record.confirmExpiresAt.toISOString(),
            confirmedAt: iso(record.confirmedAt),
            unsubscribedAt: iso(record.unsubscribedAt),
            createdAt: record.createdAt.toISOString(),
            updatedAt: record.updatedAt.toISOString(),
        }
    }

    private deliveryView(delivery: StatusPageAdminDeliveryRecord) {
        return {
            id: delivery.id,
            attempt: delivery.attempt,
            delivered: delivery.deliveredAt !== null,
            responseStatus: delivery.responseStatus,
            error:
                delivery.error === null
                    ? null
                    : sanitizeAdminErrorReason(delivery.error),
            deliveredAt: iso(delivery.deliveredAt),
            createdAt: delivery.createdAt.toISOString(),
        }
    }

    private resolvePage(rootId: string) {
        return Effect.gen(function* () {
            if (!UUID.test(rootId)) {
                return yield* new StatusPageRootNotFoundError({ rootId })
            }
            const projectReads = yield* ProjectReadsPort
            const tree = yield* projectReads.effect.group.tree({})
            const root = tree.groups.find(
                (group) => group.id === rootId && group.parentId === null
            )
            if (root === undefined) {
                return yield* new StatusPageRootNotFoundError({ rootId })
            }
            const store = yield* StatusPageAdminStorePort
            const page = yield* store.findPageByRootGroupId(root.id)
            if (page === null) return null
            // A page row whose organization is not the active tenant is not
            // visible even if the caller's tree somehow carries the root id.
            if (page.organizationId !== currentOrganizationId()) {
                return yield* new StatusPageRootNotFoundError({ rootId })
            }
            return page
        })
    }

    private resolveSubscriber(rootId: string, subscriberId: string) {
        return Effect.gen({ self: this }, function* () {
            if (!UUID.test(subscriberId)) {
                return yield* new StatusPageAdminSubscriberNotFoundError({
                    rootId,
                    subscriberId,
                })
            }
            const page = yield* this.resolvePage(rootId)
            const store = yield* StatusPageAdminStorePort
            if (page === null) {
                return yield* new StatusPageAdminSubscriberNotFoundError({
                    rootId,
                    subscriberId,
                })
            }
            const subscriber = yield* store.findSubscriberForPage(
                page.id,
                subscriberId
            )
            if (subscriber === null) {
                return yield* new StatusPageAdminSubscriberNotFoundError({
                    rootId,
                    subscriberId,
                })
            }
            const suppression = yield* store.findSuppression(
                page.id,
                subscriber.channel,
                subscriberAddressHash(subscriber.channel, subscriber.address)
            )
            return { page, subscriber, suppression } satisfies ResolvedPage
        })
    }

    private quietAudit(input: {
        readonly actor: StatusPageAdminActor
        readonly action: string
        readonly subscriberId: string
        readonly pageSlug: string
        readonly channel: StatusPageAdminChannel
        readonly pathAction: string
        readonly summary: string
        readonly status: number
        readonly reason?: string
    }) {
        return Effect.gen(function* () {
            const audit = yield* PlatformAuditService
            yield* audit.recordQuietly({
                actorUserId: input.actor.userId,
                actorLabel: input.actor.label,
                action: `status-page.subscriber.${input.action}`,
                resourceType: 'status_page_subscriber',
                resourceId: input.subscriberId,
                summary: input.summary,
                metadata: {
                    method: 'POST',
                    path: `/status-page/admin/subscribers/${input.subscriberId}/${input.pathAction}`,
                    status: input.status,
                    ...(input.reason === undefined || input.reason === ''
                        ? {}
                        : { reason: input.reason }),
                },
            })
        })
    }

    private requireNotSuppressed(
        subscriber: StatusPageAdminSubscriberRecord,
        suppression: StatusPageAdminSuppressionRecord | null,
        action: string
    ): Effect.Effect<void, StatusPageAdminSubscriberSuppressedError> {
        if (suppression === null) return Effect.void
        return Effect.fail(
            new StatusPageAdminSubscriberSuppressedError({
                addressHash: subscriberAddressHash(
                    subscriber.channel,
                    subscriber.address
                ),
                reason: suppression.reason,
                action,
                manualPath: STATUS_PAGE_ADMIN_SUPPRESSION_MANUAL_PATH,
            })
        )
    }

    listSubscribers(
        input: StatusPageAdminSubscribersListQuery
    ): ReturnType<StatusPageAdminServiceShape['listSubscribers']> {
        return Effect.gen({ self: this }, function* () {
            const limit = input.limit
            const offset = input.offset
            if (
                !Number.isInteger(limit) ||
                limit < 1 ||
                limit > LIMIT_MAX ||
                !Number.isInteger(offset) ||
                offset < 0 ||
                offset > OFFSET_MAX
            ) {
                return yield* new StatusPageAdminInvalidInputError({
                    reason: 'List pagination is out of bounds.',
                })
            }
            const status: string | undefined = input.status
            if (
                status !== undefined &&
                status !== 'pending' &&
                status !== 'confirmed' &&
                status !== 'unsubscribed'
            ) {
                return yield* new StatusPageAdminInvalidInputError({
                    reason: 'Unknown subscriber status filter.',
                })
            }
            const channel: string | undefined = input.channel
            if (
                channel !== undefined &&
                channel !== 'email' &&
                channel !== 'webhook'
            ) {
                return yield* new StatusPageAdminInvalidInputError({
                    reason: 'Unknown subscriber channel filter.',
                })
            }
            const queryText = input.query?.trim() ?? ''
            if (queryText.length > STATUS_PAGE_ADMIN_QUERY_MAX) {
                return yield* new StatusPageAdminInvalidInputError({
                    reason: `Search text must be at most ${String(STATUS_PAGE_ADMIN_QUERY_MAX)} characters.`,
                })
            }
            const page = yield* this.resolvePage(input.rootId)
            if (page === null) {
                return {
                    items: [],
                    total: 0,
                    limit,
                    offset,
                    hasMore: false,
                }
            }
            const store = yield* StatusPageAdminStorePort
            const listed = yield* store.listSubscribers({
                pageId: page.id,
                ...(status === undefined ? {} : { status }),
                ...(channel === undefined ? {} : { channel }),
                ...(queryText === '' ? {} : { queryText }),
                limit,
                offset,
            })
            const hashes = listed.items.map((record) =>
                subscriberAddressHash(record.channel, record.address)
            )
            const suppressions = yield* store.listSuppressions(page.id, hashes)
            const suppressionByKey = new Map(
                suppressions.map((row) => [
                    `${row.channel}:${row.addressHash}`,
                    row,
                ])
            )
            const items = listed.items.map((record) => {
                const hash = subscriberAddressHash(
                    record.channel,
                    record.address
                )
                return this.maskedView(
                    record,
                    suppressionByKey.get(`${record.channel}:${hash}`) ?? null
                )
            })
            return {
                items,
                total: listed.total,
                limit,
                offset,
                hasMore: offset + items.length < listed.total,
            }
        })
    }

    getSubscriber(
        rootId: string,
        subscriberId: string
    ): ReturnType<StatusPageAdminServiceShape['getSubscriber']> {
        return Effect.gen({ self: this }, function* () {
            const resolved = yield* this.resolveSubscriber(rootId, subscriberId)
            const store = yield* StatusPageAdminStorePort
            const latest = yield* store.latestDelivery(resolved.subscriber.id)
            return {
                ...this.maskedView(resolved.subscriber, resolved.suppression),
                lastDelivery:
                    latest === null ? null : this.deliveryView(latest),
            }
        })
    }

    verifySubscriber(
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ): ReturnType<StatusPageAdminServiceShape['verifySubscriber']> {
        return Effect.gen({ self: this }, function* () {
            const resolved = yield* this.resolveSubscriber(rootId, subscriberId)
            yield* this.requireNotSuppressed(
                resolved.subscriber,
                resolved.suppression,
                'verify'
            )
            const store = yield* StatusPageAdminStorePort
            const now = new Date(this.now())
            const updated = yield* store.patchSubscriber({
                pageId: resolved.page.id,
                subscriberId: resolved.subscriber.id,
                status: 'confirmed',
                confirmedAt: now,
                unsubscribedAt: null,
            })
            yield* store.recordAdminEvent({
                pageId: resolved.page.id,
                subscriberId: resolved.subscriber.id,
                action: 'verify',
                actorUserId: actor.userId,
                detail: { previousStatus: resolved.subscriber.status },
            })
            yield* this.quietAudit({
                actor,
                action: 'verify',
                subscriberId: resolved.subscriber.id,
                pageSlug: resolved.page.slug,
                channel: resolved.subscriber.channel,
                pathAction: 'verify',
                summary: `Verified a status-page subscriber (${resolved.subscriber.channel}) on ${resolved.page.slug}`,
                status: 200,
            })
            return this.maskedView(updated, null)
        })
    }

    removeSubscriber(
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ): ReturnType<StatusPageAdminServiceShape['removeSubscriber']> {
        return Effect.gen({ self: this }, function* () {
            const resolved = yield* this.resolveSubscriber(rootId, subscriberId)
            const store = yield* StatusPageAdminStorePort
            const now = new Date(this.now())
            const updated = yield* store.patchSubscriber({
                pageId: resolved.page.id,
                subscriberId: resolved.subscriber.id,
                status: 'unsubscribed',
                unsubscribedAt: resolved.subscriber.unsubscribedAt ?? now,
            })
            yield* store.recordAdminEvent({
                pageId: resolved.page.id,
                subscriberId: resolved.subscriber.id,
                action: 'remove',
                actorUserId: actor.userId,
                detail: { previousStatus: resolved.subscriber.status },
            })
            yield* this.quietAudit({
                actor,
                action: 'remove',
                subscriberId: resolved.subscriber.id,
                pageSlug: resolved.page.slug,
                channel: resolved.subscriber.channel,
                pathAction: 'remove',
                summary: `Unsubscribed a status-page subscriber (${resolved.subscriber.channel}) on ${resolved.page.slug}`,
                status: 200,
            })
            return this.maskedView(updated, resolved.suppression)
        })
    }

    resendConfirmation(
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ): ReturnType<StatusPageAdminServiceShape['resendConfirmation']> {
        return Effect.gen({ self: this }, function* () {
            const resolved = yield* this.resolveSubscriber(rootId, subscriberId)
            const { page, subscriber, suppression } = resolved
            if (subscriber.channel !== 'email') {
                return yield* new StatusPageAdminInvalidStateError({
                    action: 'resend_confirmation',
                    state: subscriber.channel,
                    reason: 'Confirmation resend is only available for email subscribers.',
                })
            }
            yield* this.requireNotSuppressed(
                subscriber,
                suppression,
                'resend_confirmation'
            )
            const store = yield* StatusPageAdminStorePort
            const attempt =
                (yield* store.countConfirmationDeliveries(subscriber.id)) + 1
            const token = generateSubscriptionToken()
            const tokenHash = hashSubscriptionToken(token)
            const expiresAt = new Date(this.now() + SUBSCRIPTION_CONFIRM_TTL_MS)
            const confirmUrl = `/status/subscriptions/confirm?token=${token}`
            const emailOption = yield* Effect.serviceOption(StatusPageEmailPort)
            const outcome: { delivered: boolean; error: string | null } =
                Option.isNone(emailOption)
                    ? { delivered: false, error: 'email delivery is not wired' }
                    : yield* emailOption.value
                          .send({
                              to: subscriber.address,
                              subject: `Confirm your ${page.title || 'status page'} subscription`,
                              text: `Confirm your ${page.title || 'status page'} subscription:\n${confirmUrl}\nThis link expires soon. Ignore this message if you did not subscribe.`,
                          })
                          .pipe(
                              Effect.as({ delivered: true, error: null }),
                              Effect.catch((error) =>
                                  Effect.succeed({
                                      delivered: false,
                                      error: adminErrorReasonOf(error),
                                  })
                              )
                          )
            const addressHash = subscriberAddressHash(
                subscriber.channel,
                subscriber.address
            )
            if (!outcome.delivered) {
                const reason = sanitizeAdminErrorReason(
                    outcome.error ?? 'delivery failed'
                )
                yield* store.recordConfirmationDelivery({
                    subscriberId: subscriber.id,
                    attempt,
                    error: reason,
                    deliveredAt: null,
                })
                yield* store.recordAdminEvent({
                    pageId: page.id,
                    subscriberId: subscriber.id,
                    action: 'resend_confirmation',
                    actorUserId: actor.userId,
                    detail: {
                        outcome: 'refused',
                        attempt,
                        dependency: STATUS_PAGE_ADMIN_SMTP_DEPENDENCY,
                        reason,
                    },
                })
                yield* this.quietAudit({
                    actor,
                    action: 'resend',
                    subscriberId: subscriber.id,
                    pageSlug: page.slug,
                    channel: subscriber.channel,
                    pathAction: 'resend',
                    summary: `Refused to resend status-page confirmation (SMTP unavailable) on ${page.slug}`,
                    status: 424,
                })
                return yield* new StatusPageAdminDeliveryUnavailableError({
                    dependency: STATUS_PAGE_ADMIN_SMTP_DEPENDENCY,
                    reason,
                    manualPath: STATUS_PAGE_ADMIN_SMTP_MANUAL_PATH,
                    subscriberId: subscriber.id,
                    addressHash,
                })
            }
            // Re-check suppression before rotating: if it appeared during the
            // send, the mail left but the stale/live token is not extended.
            const suppressionNow = yield* store.findSuppression(
                page.id,
                subscriber.channel,
                addressHash
            )
            if (suppressionNow !== null) {
                yield* store.recordConfirmationDelivery({
                    subscriberId: subscriber.id,
                    attempt,
                    error: null,
                    deliveredAt: new Date(this.now()),
                })
                yield* store.recordAdminEvent({
                    pageId: page.id,
                    subscriberId: subscriber.id,
                    action: 'resend_confirmation',
                    actorUserId: actor.userId,
                    detail: {
                        outcome: 'refused',
                        attempt,
                        dependency: 'suppression',
                    },
                })
                yield* this.quietAudit({
                    actor,
                    action: 'resend',
                    subscriberId: subscriber.id,
                    pageSlug: page.slug,
                    channel: subscriber.channel,
                    pathAction: 'resend',
                    summary: `Refused to resend status-page confirmation (address suppressed) on ${page.slug}`,
                    status: 409,
                })
                return yield* new StatusPageAdminSubscriberSuppressedError({
                    addressHash,
                    reason: suppressionNow.reason,
                    action: 'resend_confirmation',
                    manualPath: STATUS_PAGE_ADMIN_SUPPRESSION_MANUAL_PATH,
                })
            }
            const updated = yield* store.patchSubscriber({
                pageId: page.id,
                subscriberId: subscriber.id,
                status: 'pending',
                confirmedAt: null,
                unsubscribedAt: null,
                confirmTokenHash: tokenHash,
                confirmExpiresAt: expiresAt,
            })
            yield* store.recordConfirmationDelivery({
                subscriberId: subscriber.id,
                attempt,
                error: null,
                deliveredAt: new Date(this.now()),
            })
            yield* store.recordAdminEvent({
                pageId: page.id,
                subscriberId: subscriber.id,
                action: 'resend_confirmation',
                actorUserId: actor.userId,
                detail: { outcome: 'delivered', attempt },
            })
            yield* this.quietAudit({
                actor,
                action: 'resend',
                subscriberId: subscriber.id,
                pageSlug: page.slug,
                channel: subscriber.channel,
                pathAction: 'resend',
                summary: `Resent status-page confirmation (email) on ${page.slug}`,
                status: 200,
            })
            return this.maskedView(updated, null)
        })
    }

    suppressSubscriber(
        rootId: string,
        subscriberId: string,
        input: Pick<StatusPageAdminSubscriberSuppressInput, 'reason'>,
        actor: StatusPageAdminActor
    ): ReturnType<StatusPageAdminServiceShape['suppressSubscriber']> {
        return Effect.gen({ self: this }, function* () {
            const reason = (input.reason ?? '').trim()
            if (reason.length > STATUS_PAGE_ADMIN_REASON_MAX) {
                return yield* new StatusPageAdminInvalidInputError({
                    reason: `Suppression reason must be at most ${String(STATUS_PAGE_ADMIN_REASON_MAX)} characters.`,
                })
            }
            const resolved = yield* this.resolveSubscriber(rootId, subscriberId)
            const store = yield* StatusPageAdminStorePort
            const addressHash = subscriberAddressHash(
                resolved.subscriber.channel,
                resolved.subscriber.address
            )
            const alreadySuppressed = resolved.suppression !== null
            const suppression = yield* store.upsertSuppression({
                pageId: resolved.page.id,
                channel: resolved.subscriber.channel,
                addressHash,
                addressHint: maskSubscriberAddress(
                    resolved.subscriber.channel,
                    resolved.subscriber.address
                ),
                reason,
                createdBy: actor.userId,
            })
            yield* store.recordAdminEvent({
                pageId: resolved.page.id,
                subscriberId: resolved.subscriber.id,
                action: 'suppress',
                actorUserId: actor.userId,
                detail: {
                    alreadySuppressed,
                    reason: reason.slice(0, STATUS_PAGE_ADMIN_REASON_MAX),
                },
            })
            yield* this.quietAudit({
                actor,
                action: 'suppress',
                subscriberId: resolved.subscriber.id,
                pageSlug: resolved.page.slug,
                channel: resolved.subscriber.channel,
                pathAction: 'suppress',
                summary: `Suppressed a status-page subscriber (${resolved.subscriber.channel}) on ${resolved.page.slug}`,
                status: 200,
                reason: sanitizeAdminErrorReason(reason),
            })
            return this.maskedView(resolved.subscriber, suppression)
        })
    }

    unsuppressSubscriber(
        rootId: string,
        subscriberId: string,
        actor: StatusPageAdminActor
    ): ReturnType<StatusPageAdminServiceShape['unsuppressSubscriber']> {
        return Effect.gen({ self: this }, function* () {
            const resolved = yield* this.resolveSubscriber(rootId, subscriberId)
            if (resolved.suppression === null) {
                return yield* new StatusPageAdminInvalidStateError({
                    action: 'unsuppress',
                    state: 'not_suppressed',
                    reason: 'That address is not suppressed on this status page.',
                })
            }
            const store = yield* StatusPageAdminStorePort
            const deleted = yield* store.deleteSuppression(
                resolved.page.id,
                resolved.subscriber.channel,
                subscriberAddressHash(
                    resolved.subscriber.channel,
                    resolved.subscriber.address
                )
            )
            if (!deleted) {
                return yield* new StatusPageAdminInvalidStateError({
                    action: 'unsuppress',
                    state: 'not_suppressed',
                    reason: 'That address is not suppressed on this status page.',
                })
            }
            yield* store.recordAdminEvent({
                pageId: resolved.page.id,
                subscriberId: resolved.subscriber.id,
                action: 'unsuppress',
                actorUserId: actor.userId,
                detail: {},
            })
            yield* this.quietAudit({
                actor,
                action: 'unsuppress',
                subscriberId: resolved.subscriber.id,
                pageSlug: resolved.page.slug,
                channel: resolved.subscriber.channel,
                pathAction: 'unsuppress',
                summary: `Lifted suppression for a status-page subscriber (${resolved.subscriber.channel}) on ${resolved.page.slug}`,
                status: 200,
            })
            return this.maskedView(resolved.subscriber, null)
        })
    }
}

export class StatusPageAdminService extends Context.Service<
    StatusPageAdminService,
    StatusPageAdminServiceShape
>()('bff/StatusPageAdminService') {
    static readonly live = StatusPageAdminServiceImpl
}
