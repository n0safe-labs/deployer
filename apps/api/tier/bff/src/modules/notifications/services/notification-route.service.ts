import { randomUUID } from 'node:crypto'

import { Context, Effect } from 'effect'

import type {
    NotificationRoute,
    NotificationRouteAck,
    NotificationRouteAcksView,
    NotificationRouteChannelReadiness,
    NotificationRouteCreate,
    NotificationRouteDigest,
    NotificationRouteDigestFlushResult,
    NotificationRouteDigestsView,
    NotificationRouteEscalation,
    NotificationRouteUpdate,
    NotificationRoutesView,
} from '@deployer/bff-contracts/modules/notifications'
import type { ApiEnv } from '@deployer/env'
import {
    DatabasePort,
    type StorageFailure,
} from '@deployer/shared/core/modules/database/storage'
import {
    AlertRuleRepository,
    EVENT_REGISTRY,
    NotificationDispatcher,
    NotificationRepository,
    OnCallRepository,
    alertRuleDefinitionOfRow,
    resolveSmtpConfig,
} from '@deployer/shared/core/modules/notifications/index'
import type {
    AlertRuleWrite,
    EscalationPolicyRow,
    EscalationStepRow,
    NotificationChannelRow,
} from '@deployer/shared/core/modules/notifications/index'

import { PlatformAuditRepository } from '../../platform-audit/repositories/platform-audit.repository'
import { requestAuditMetadata } from '../../platform-audit/services/platform-audit.metadata'
import { PlatformAuditService } from '../../platform-audit/services/platform-audit.service'
import {
    NotificationAckNotFoundError,
    NotificationRouteInvalidError,
    NotificationRouteNotFoundError,
} from '../notifications.errors'
import {
    ackOverdue,
    channelReadinessForRoute,
    escalationSummaryOf,
    routeProblems,
    routeRuleWrite,
} from '../notifications.model'
import { NotificationEnvPort } from '../notifications.ports'
import {
    NotificationRouteRepository,
    type NotificationRouteAckViewRow,
    type NotificationRouteDigestViewRow,
    type NotificationRouteRow,
    type NotificationRouteRuleLink,
    type NotificationRouteWrite,
} from '../repositories/notification-route.repository'

import { processClaimedDigest } from './notification-route-digest-delivery'
import {
    buildDigestFlusherStatus,
    NOTIFICATION_ROUTE_DIGEST_FLUSH_INTERVAL_MS,
} from './notification-route-digest-flusher.service'

import type { NotificationSettingsActor } from './notification-settings.service'

/** The list reads never return an unbounded page; a settings screen has no infinite scroll. */
const LIST_LIMIT = 200
const RECENT_LIMIT = 100
const FLUSH_LIMIT = 200
/** Manual flush claims use a short lease in case the request process dies. */
const MANUAL_CLAIM_TTL_MS = 5 * 60_000

const invalid = (reason: string): NotificationRouteInvalidError =>
    new NotificationRouteInvalidError({ reason })

const envSource = (env: {
    readonly get: (key: keyof ApiEnv) => unknown
}): { readonly get: (key: string) => unknown } => ({
    get: (key: string) => env.get(key as keyof ApiEnv),
})

const isSmtpConfigured = (env: {
    readonly get: (key: keyof ApiEnv) => unknown
}): boolean => resolveSmtpConfig(envSource(env)).status === 'configured'

const asWrite = (
    input: NotificationRouteCreate,
    createdBy: string | null
): NotificationRouteWrite => ({
    name: input.name.trim(),
    description: input.description,
    enabled: input.enabled,
    scope: input.scope,
    projectId: input.projectId,
    serviceId: input.serviceId,
    environmentId: input.environmentId,
    eventTypes: [...new Set(input.eventTypes)],
    severities: [...new Set(input.severities)],
    channelIds: [...new Set(input.channelIds)],
    cooldownSeconds: input.cooldownSeconds,
    escalationPolicyId: input.escalationPolicyId,
    acknowledgeWithinMinutes: input.acknowledgeWithinMinutes,
    digestWindowMinutes: input.digestWindowMinutes,
    createdBy,
})

/**
 * Merge an edit onto the stored row.
 *
 * A scope change CLEARS the ids that belonged to the old scope, so a project
 * route edited into a service route cannot keep both targets (which the row
 * CHECK would refuse anyway). Null on a nullable field is an explicit clear;
 * undefined keeps the stored value.
 */
function mergeWrite(
    existing: NotificationRouteRow,
    input: NotificationRouteUpdate
): NotificationRouteWrite {
    const scope = input.scope ?? existing.scope
    const projectId =
        scope === 'project'
            ? input.projectId === undefined
                ? existing.projectId
                : input.projectId
            : null
    const serviceId =
        scope === 'service'
            ? input.serviceId === undefined
                ? existing.serviceId
                : input.serviceId
            : null
    const environmentId =
        scope === 'environment'
            ? input.environmentId === undefined
                ? existing.environmentId
                : input.environmentId
            : null
    return {
        name: input.name === undefined ? existing.name : input.name.trim(),
        description:
            input.description === undefined
                ? existing.description
                : input.description,
        enabled: input.enabled ?? existing.enabled,
        scope,
        projectId,
        serviceId,
        environmentId,
        eventTypes:
            input.eventTypes === undefined
                ? [...existing.eventTypes]
                : [...new Set(input.eventTypes)],
        severities:
            input.severities === undefined
                ? [...existing.severities]
                : [...new Set(input.severities)],
        channelIds:
            input.channelIds === undefined
                ? [...existing.channelIds]
                : [...new Set(input.channelIds)],
        cooldownSeconds: input.cooldownSeconds ?? existing.cooldownSeconds,
        escalationPolicyId:
            input.escalationPolicyId === undefined
                ? existing.escalationPolicyId
                : input.escalationPolicyId,
        acknowledgeWithinMinutes:
            input.acknowledgeWithinMinutes ?? existing.acknowledgeWithinMinutes,
        digestWindowMinutes:
            input.digestWindowMinutes ?? existing.digestWindowMinutes,
        createdBy: existing.createdBy,
    }
}

type PolicyView = {
    readonly policy: EscalationPolicyRow
    readonly steps: readonly EscalationStepRow[]
}

export type NotificationRoutesServiceShape = {
    readonly overview: () => Effect.Effect<
        NotificationRoutesView,
        StorageFailure,
        | NotificationRouteRepository
        | NotificationRepository
        | OnCallRepository
        | NotificationEnvPort
    >
    readonly create: (
        actor: NotificationSettingsActor,
        input: NotificationRouteCreate
    ) => Effect.Effect<
        NotificationRoute,
        StorageFailure | NotificationRouteInvalidError,
        | NotificationRouteRepository
        | AlertRuleRepository
        | NotificationRepository
        | OnCallRepository
        | NotificationEnvPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly update: (
        actor: NotificationSettingsActor,
        id: string,
        input: NotificationRouteUpdate
    ) => Effect.Effect<
        NotificationRoute,
        | StorageFailure
        | NotificationRouteInvalidError
        | NotificationRouteNotFoundError,
        | NotificationRouteRepository
        | AlertRuleRepository
        | NotificationRepository
        | OnCallRepository
        | NotificationEnvPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly remove: (
        actor: NotificationSettingsActor,
        id: string
    ) => Effect.Effect<
        { readonly deleted: true },
        StorageFailure | NotificationRouteNotFoundError,
        | NotificationRouteRepository
        | AlertRuleRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly acks: () => Effect.Effect<
        NotificationRouteAcksView,
        StorageFailure,
        NotificationRouteRepository
    >
    readonly acknowledge: (
        actor: NotificationSettingsActor,
        id: string
    ) => Effect.Effect<
        NotificationRouteAck,
        StorageFailure | NotificationAckNotFoundError,
        | NotificationRouteRepository
        | OnCallRepository
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
    readonly digests: () => Effect.Effect<
        NotificationRouteDigestsView,
        StorageFailure,
        | NotificationRouteRepository
        | NotificationRepository
        | NotificationEnvPort
    >
    readonly flush: (
        actor: NotificationSettingsActor,
        routeId: string | null
    ) => Effect.Effect<
        NotificationRouteDigestFlushResult,
        StorageFailure,
        | NotificationRouteRepository
        | NotificationRepository
        | NotificationDispatcher
        | NotificationEnvPort
        | PlatformAuditService
        | PlatformAuditRepository
        | DatabasePort
    >
}

/**
 * Routing rules, acknowledgements and digests.
 *
 * ── THE PROJECTION IS THE POINT ─────────────────────────────────────────────
 * A save writes the route row and one `alert_rules` row per event type through
 * the shared repository, then records the ids in the projection map. Delivery
 * stays with `NotificationDispatcher`: this service never sends an alert. The
 * map is diffed on update and used on delete, so only the rules a route created
 * are ever touched.
 *
 * ── WHAT IS NOT HERE ───────────────────────────────────────────────────────
 * Escalation steps stay with the on-call worker in identity. An acknowledgement
 * stops that worker for the resource through `OnCallRepository`; it does not
 * run a second escalation pass. Digests flush on a background timer or when an
 * operator asks; both claim rows through the same lease path so neither can
 * send the same digest concurrently.
 */
export class NotificationRoutesService extends Context.Service<
    NotificationRoutesService,
    NotificationRoutesServiceShape
>()('bff/NotificationRoutesService') {
    static readonly live = class NotificationRoutesServiceImpl implements NotificationRoutesServiceShape {
        private policyViewOf(
            policies: readonly PolicyView[],
            policyId: string | null
        ): NotificationRouteEscalation | null {
            if (policyId === null) return null
            const view = policies.find((entry) => entry.policy.id === policyId)
            if (view === undefined) return null
            return escalationSummaryOf({
                policyId: view.policy.id,
                policyName: view.policy.name,
                enabled: view.policy.enabled,
                repeatCount: view.policy.repeatCount,
                repeatAfterMinutes: view.policy.repeatAfterMinutes,
                steps: view.steps.map((step) => ({
                    position: step.position,
                    afterMinutes: step.afterMinutes,
                    channelIds: step.channelIds,
                    userIds: step.userIds,
                })),
            })
        }

        private readinessOf(input: {
            readonly channelId: string
            readonly channel: NotificationChannelRow | null
            readonly smtpConfigured: boolean
        }): NotificationRouteChannelReadiness {
            return channelReadinessForRoute(input)
        }

        private routeView(
            row: NotificationRouteRow,
            policies: readonly PolicyView[],
            channels: ReadonlyMap<string, NotificationChannelRow | null>,
            smtp: boolean
        ): NotificationRoute {
            return {
                id: row.id,
                name: row.name,
                description: row.description,
                enabled: row.enabled,
                scope: row.scope,
                projectId: row.projectId,
                serviceId: row.serviceId,
                environmentId: row.environmentId,
                eventTypes: [...row.eventTypes],
                severities: [...row.severities],
                channelIds: [...row.channelIds],
                channels: row.channelIds.map((channelId) =>
                    this.readinessOf({
                        channelId,
                        channel: channels.get(channelId) ?? null,
                        smtpConfigured: smtp,
                    })
                ),
                cooldownSeconds: row.cooldownSeconds,
                escalationPolicyId: row.escalationPolicyId,
                escalation: this.policyViewOf(policies, row.escalationPolicyId),
                notes:
                    row.escalationPolicyId === null
                        ? []
                        : [
                              'The projected rules bind this policy in alert_rule_escalation_bindings. The identity escalation worker does not read that join yet, so it still pages its configured default/bound policy.',
                          ],
                acknowledgeWithinMinutes: row.acknowledgeWithinMinutes,
                digestWindowMinutes: row.digestWindowMinutes,
                createdBy: row.createdBy,
                createdAt: row.createdAt.toISOString(),
                updatedAt: row.updatedAt.toISOString(),
            }
        }

        /** Load the channels a set of routes names, once each. */
        private channelsOf(
            routes: readonly { readonly channelIds: readonly string[] }[]
        ): Effect.Effect<
            ReadonlyMap<string, NotificationChannelRow | null>,
            StorageFailure,
            NotificationRepository
        > {
            return Effect.gen(function* () {
                const repository = yield* NotificationRepository
                const ids = [
                    ...new Set(routes.flatMap((route) => route.channelIds)),
                ]
                const entries = yield* Effect.forEach(
                    ids,
                    (id) =>
                        Effect.map(
                            repository.findChannel(id),
                            (row) => [id, row] as const
                        ),
                    { concurrency: 4 }
                )
                return new Map(entries)
            })
        }

        private policyFor(
            policyId: string | null
        ): Effect.Effect<PolicyView[], StorageFailure, OnCallRepository> {
            if (policyId === null) return Effect.succeed([])
            return Effect.gen(function* () {
                const repository = yield* OnCallRepository
                const view = yield* repository.findPolicyWithSteps(policyId)
                return view === null
                    ? []
                    : [{ policy: view.policy, steps: view.steps }]
            })
        }

        private smtpFlag(): Effect.Effect<boolean, never, NotificationEnvPort> {
            return Effect.gen(function* () {
                const env = yield* NotificationEnvPort
                return isSmtpConfigured(env)
            })
        }

        overview(): ReturnType<NotificationRoutesServiceShape['overview']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const onCall = yield* OnCallRepository
                const [rows, policies, smtp] = yield* Effect.all(
                    [
                        repository.listRoutes(),
                        onCall.listPoliciesWithSteps(),
                        this.smtpFlag(),
                    ],
                    { concurrency: 3 }
                )
                const channels = yield* this.channelsOf(rows)
                return {
                    routes: rows.map((row) =>
                        this.routeView(row, policies, channels, smtp)
                    ),
                    escalationPolicies: policies.map((view) => ({
                        id: view.policy.id,
                        name: view.policy.name,
                        enabled: view.policy.enabled,
                        isDefault: view.policy.isDefault,
                    })),
                    events: EVENT_REGISTRY.map((event) => ({
                        type: event.type,
                        severity: event.severity,
                        producer: event.producer,
                    })),
                    generatedAt: new Date().toISOString(),
                }
            })
        }

        create(
            actor: NotificationSettingsActor,
            input: NotificationRouteCreate
        ): ReturnType<NotificationRoutesServiceShape['create']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const rules = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const write = asWrite(input, actor.userId)
                const problems = routeProblems(write)
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid route')
                    )

                const row = yield* repository.createRoute(write)
                yield* this.project(row, []).pipe(
                    Effect.catchIf(
                        () => true,
                        (error) =>
                            // Do not leave a route whose projection failed
                            // half-written: delete the rules the partial save
                            // created (the label is the only handle we have),
                            // then the route itself.
                            rules.listAlertRules().pipe(
                                Effect.map((candidates) =>
                                    candidates.filter(
                                        (rule) =>
                                            alertRuleDefinitionOfRow(rule)
                                                .labels.notification_route ===
                                            row.id
                                    )
                                ),
                                Effect.flatMap((candidates) =>
                                    Effect.forEach(
                                        candidates,
                                        (rule) =>
                                            rules.deleteAlertRule(rule.id),
                                        { discard: true }
                                    )
                                ),
                                Effect.catchIf(
                                    () => true,
                                    () => Effect.void
                                ),
                                Effect.andThen(
                                    repository.deleteRoute(row.id).pipe(
                                        Effect.catchIf(
                                            () => true,
                                            () => Effect.void
                                        )
                                    )
                                ),
                                Effect.andThen(Effect.fail(error))
                            )
                    )
                )
                const [policies, channels, smtp] = yield* Effect.all(
                    [
                        this.policyFor(row.escalationPolicyId),
                        this.channelsOf([row]),
                        this.smtpFlag(),
                    ],
                    { concurrency: 3 }
                )

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'notification.route.created',
                    resourceType: 'notification_route',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Created notification route '${row.name}' (${row.scope})`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/notifications/routes',
                        200,
                        ['name', 'scope', 'eventTypes', 'channelIds']
                    ),
                })
                return this.routeView(row, policies, channels, smtp)
            })
        }

        update(
            actor: NotificationSettingsActor,
            id: string,
            input: NotificationRouteUpdate
        ): ReturnType<NotificationRoutesServiceShape['update']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findRoute(id)
                if (existing === null)
                    return yield* new NotificationRouteNotFoundError({ id })

                const merged = mergeWrite(existing, input)
                const problems = routeProblems(merged)
                if (problems.length > 0)
                    return yield* Effect.fail(
                        invalid(problems[0] ?? 'invalid route')
                    )

                const row = yield* repository.updateRoute(id, merged)
                if (row === null)
                    return yield* new NotificationRouteNotFoundError({ id })
                yield* this.project(row, existing.eventTypes)
                const [policies, channels, smtp] = yield* Effect.all(
                    [
                        this.policyFor(row.escalationPolicyId),
                        this.channelsOf([row]),
                        this.smtpFlag(),
                    ],
                    { concurrency: 3 }
                )

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'notification.route.updated',
                    resourceType: 'notification_route',
                    resourceId: row.id,
                    projectId: row.projectId,
                    serviceId: row.serviceId,
                    summary: `Updated notification route '${row.name}'`,
                    metadata: requestAuditMetadata(
                        'PATCH',
                        `/notifications/routes/${id}`,
                        200,
                        Object.keys(input)
                    ),
                })
                return this.routeView(row, policies, channels, smtp)
            })
        }

        remove(
            actor: NotificationSettingsActor,
            id: string
        ): ReturnType<NotificationRoutesServiceShape['remove']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const rules = yield* AlertRuleRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findRoute(id)
                if (existing === null)
                    return yield* new NotificationRouteNotFoundError({ id })

                const [links, projected] = yield* Effect.all([
                    repository.listRouteAlertRules(id),
                    rules.listAlertRules(),
                ])
                const owned = new Set(
                    projected
                        .filter(
                            (rule) =>
                                alertRuleDefinitionOfRow(rule).labels
                                    .notification_route === id
                        )
                        .map((rule) => rule.id)
                )
                for (const link of links)
                    if (link.alertRuleId !== null) owned.add(link.alertRuleId)
                if (owned.size > 0)
                    yield* repository.deleteEscalationBindingsForRules([
                        ...owned,
                    ])
                for (const ruleId of owned) yield* rules.deleteAlertRule(ruleId)

                const deleted = yield* repository.deleteRoute(id)
                if (!deleted)
                    return yield* new NotificationRouteNotFoundError({ id })

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'notification.route.deleted',
                    resourceType: 'notification_route',
                    resourceId: id,
                    projectId: existing.projectId,
                    serviceId: existing.serviceId,
                    summary: `Deleted notification route '${existing.name}'`,
                    metadata: requestAuditMetadata(
                        'DELETE',
                        `/notifications/routes/${id}`,
                        200,
                        ['name']
                    ),
                })
                return { deleted: true as const }
            })
        }

        acks(): ReturnType<NotificationRoutesServiceShape['acks']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const rows = yield* repository.listPendingAcks(LIST_LIMIT)
                const at = new Date()
                const acks = rows.map((row) => this.ackView(row, at))
                return {
                    acks,
                    pendingCount: acks.length,
                    overdueCount: acks.filter((ack) => ack.overdue).length,
                    generatedAt: at.toISOString(),
                }
            })
        }

        acknowledge(
            actor: NotificationSettingsActor,
            id: string
        ): ReturnType<NotificationRoutesServiceShape['acknowledge']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const onCall = yield* OnCallRepository
                const audit = yield* PlatformAuditService
                const existing = yield* repository.findAck(id)
                if (existing === null)
                    return yield* new NotificationAckNotFoundError({ id })

                const at = new Date()
                const row =
                    existing.state === 'pending'
                        ? yield* repository.acknowledgeAck(id, actor.userId, at)
                        : existing
                if (row === null)
                    return yield* new NotificationAckNotFoundError({ id })

                if (row.state === 'acknowledged') {
                    // The on-call worker is the existing step dispatcher; an ack
                    // stops it for this resource instead of starting a second one.
                    yield* onCall.acknowledgeEscalationsForResource(
                        row.resourceKey,
                        actor.userId,
                        at
                    )
                    yield* audit.recordQuietly({
                        actorUserId: actor.userId,
                        actorLabel: actor.label,
                        action: 'notification.route.acknowledged',
                        resourceType: 'notification_route_ack',
                        resourceId: row.id,
                        summary: `Acknowledged '${row.resourceKey}'`,
                        metadata: requestAuditMetadata(
                            'POST',
                            `/notifications/acks/${id}/acknowledge`,
                            200,
                            ['resourceKey']
                        ),
                    })
                }
                return this.ackView(row, at)
            })
        }

        digests(): ReturnType<NotificationRoutesServiceShape['digests']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const at = new Date()
                const [rows, recentRows, backlog, workerState, smtp] =
                    yield* Effect.all(
                        [
                            repository.listDigests(LIST_LIMIT),
                            repository.listRecentDigests(RECENT_LIMIT),
                            repository.countDigests(at),
                            repository.readDigestWorkerState(),
                            this.smtpFlag(),
                        ],
                        { concurrency: 5 }
                    )
                const channels = yield* this.channelsOf([
                    ...rows,
                    ...recentRows,
                ])
                const digests = rows.map((row) =>
                    this.digestView(row, channels, smtp, at)
                )
                const recentDigests = recentRows.map((row) =>
                    this.digestView(row, channels, smtp, at)
                )
                return {
                    digests,
                    pendingCount: digests.length,
                    dueCount: digests.filter((digest) => digest.due).length,
                    recentDigests,
                    flusher: buildDigestFlusherStatus({
                        state: workerState,
                        at,
                        backlog,
                        intervalMs: NOTIFICATION_ROUTE_DIGEST_FLUSH_INTERVAL_MS,
                    }),
                    generatedAt: at.toISOString(),
                }
            })
        }

        flush(
            actor: NotificationSettingsActor,
            routeId: string | null
        ): ReturnType<NotificationRoutesServiceShape['flush']> {
            return Effect.gen({ self: this }, function* () {
                const repository = yield* NotificationRouteRepository
                const audit = yield* PlatformAuditService
                const at = new Date()
                const owner = `manual:${actor.userId}:${randomUUID()}`
                const due = yield* repository.claimDueDigests({
                    owner,
                    at,
                    routeId,
                    limit: FLUSH_LIMIT,
                    claimTtlMs: MANUAL_CLAIM_TTL_MS,
                })
                const results = yield* Effect.forEach(
                    due,
                    (digest) => processClaimedDigest(digest, owner, at),
                    { concurrency: 1 }
                ).pipe(
                    Effect.ensuring(
                        Effect.forEach(
                            due,
                            (digest) =>
                                repository
                                    .releaseDigestClaim(digest.id, owner)
                                    .pipe(
                                        Effect.catchCause((cause) =>
                                            Effect.logWarning(
                                                `manual route digest claim release failed for ${digest.id}: ${String(cause)}`
                                            )
                                        )
                                    ),
                            { discard: true }
                        ).pipe(Effect.asVoid)
                    )
                )

                yield* audit.recordQuietly({
                    actorUserId: actor.userId,
                    actorLabel: actor.label,
                    action: 'notification.digest.flushed',
                    resourceType: 'notification_route_digest',
                    summary: `Flushed ${String(results.length)} route digest(s)`,
                    metadata: requestAuditMetadata(
                        'POST',
                        '/notifications/digests/flush',
                        200,
                        ['routeId']
                    ),
                })
                const count = (status: string): number =>
                    results.filter((entry) => entry.status === status).length
                return {
                    results,
                    flushedCount: count('flushed'),
                    failedCount: count('failed'),
                    notConfiguredCount: count('not_configured'),
                    suppressedCount: count('suppressed'),
                    generatedAt: at.toISOString(),
                }
            })
        }

        private ackView(
            row: NotificationRouteAckViewRow,
            at: Date
        ): NotificationRouteAck {
            const { overdue, overdueByMinutes } = ackOverdue(row.dueAt, at)
            return {
                id: row.id,
                routeId: row.routeId,
                routeName: row.routeName,
                eventId: row.eventId,
                resourceKey: row.resourceKey,
                escalationPolicyId: row.escalationPolicyId,
                escalationPolicyName: row.escalationPolicyName,
                dueAt: row.dueAt.toISOString(),
                acknowledgedAt: row.acknowledgedAt?.toISOString() ?? null,
                acknowledgedBy: row.acknowledgedBy,
                state: row.state,
                overdue,
                overdueByMinutes,
            }
        }

        private digestView(
            row: NotificationRouteDigestViewRow,
            channels: ReadonlyMap<string, NotificationChannelRow | null>,
            smtp: boolean,
            at: Date
        ): NotificationRouteDigest {
            return {
                id: row.id,
                routeId: row.routeId,
                routeName: row.routeName,
                eventId: row.eventId,
                deliveryEventId: row.deliveryEventId,
                eventType: row.eventType,
                severity: row.severity,
                title: row.title,
                body: row.body,
                resourceKey: row.resourceKey,
                projectId: row.projectId,
                link: row.link,
                channelIds: [...row.channelIds],
                channels: row.channelIds.map((channelId) =>
                    this.readinessOf({
                        channelId,
                        channel: channels.get(channelId) ?? null,
                        smtpConfigured: smtp,
                    })
                ),
                occurredAt: row.occurredAt.toISOString(),
                dueAt: row.dueAt.toISOString(),
                status: row.status,
                attempts: row.attempts,
                lastError: row.lastError,
                deliveredAt: row.deliveredAt?.toISOString() ?? null,
                due: row.dueAt <= at,
                claimOwner: row.claimOwner,
                claimExpiresAt: row.claimExpiresAt?.toISOString() ?? null,
            }
        }

        /**
         * Write one projected rule per event type and record the map.
         *
         * It also recovers a rule left behind by a failed earlier save: a rule
         * carrying this route's label for the same event type is reused instead
         * of creating a second one. That is what keeps the projection free of
         * duplicates across retries.
         */
        private project(
            route: NotificationRouteRow,
            previousEventTypes: readonly string[]
        ): Effect.Effect<
            void,
            StorageFailure,
            NotificationRouteRepository | AlertRuleRepository
        > {
            return Effect.gen(function* () {
                const store = yield* NotificationRouteRepository
                const rules = yield* AlertRuleRepository
                const [links, allRules] = yield* Effect.all([
                    store.listRouteAlertRules(route.id),
                    rules.listAlertRules(),
                ])
                const linked = new Map(
                    links.map((link) => [link.eventType, link.alertRuleId])
                )
                const projected = new Map<string, string>()
                for (const rule of allRules) {
                    const definition = alertRuleDefinitionOfRow(rule)
                    if (
                        definition.labels.notification_route === route.id &&
                        definition.condition.kind === 'event' &&
                        definition.condition.eventType !== null
                    )
                        projected.set(definition.condition.eventType, rule.id)
                }

                const at = new Date()
                const targets = [...new Set(route.eventTypes)]
                const targetSet = new Set(targets)
                const bind = (ruleId: string) =>
                    route.escalationPolicyId === null
                        ? store.deleteEscalationBindingsForRules([ruleId])
                        : store.setEscalationBinding(
                              ruleId,
                              route.escalationPolicyId,
                              at
                          )

                // Removed event types lose their projected rule. Both the stored
                // map and the label scan are considered, so a crash-induced orphan
                // is cleaned up by the next save.
                const removals = new Set<string>([
                    ...previousEventTypes,
                    ...projected.keys(),
                ])
                for (const eventType of removals) {
                    if (targetSet.has(eventType)) continue
                    const ruleId =
                        linked.get(eventType) ??
                        projected.get(eventType) ??
                        null
                    if (ruleId === null) continue
                    // Clear the policy binding before the rule's own cascade.
                    yield* store.deleteEscalationBindingsForRules([ruleId])
                    yield* rules.deleteAlertRule(ruleId)
                }

                const nextLinks: NotificationRouteRuleLink[] = []
                for (const eventType of targets) {
                    const write: AlertRuleWrite = routeRuleWrite(
                        route,
                        eventType
                    )
                    const existingId =
                        linked.get(eventType) ??
                        projected.get(eventType) ??
                        null
                    if (existingId !== null) {
                        const updated = yield* rules.updateAlertRule(
                            existingId,
                            write
                        )
                        if (updated !== null) {
                            yield* bind(updated.id)
                            nextLinks.push({
                                eventType,
                                alertRuleId: updated.id,
                            })
                            continue
                        }
                    }
                    const created = yield* rules.createAlertRule(write)
                    yield* bind(created.id)
                    nextLinks.push({ eventType, alertRuleId: created.id })
                }
                yield* store.replaceRouteAlertRules(route.id, nextLinks)
            })
        }
    }
}
