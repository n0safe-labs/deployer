import { Context, Effect } from 'effect'

import type {
    IdentityNotificationRouteAckRow as NotificationRouteAckRow,
    IdentityNotificationRouteAckViewRow as NotificationRouteAckViewRow,
    IdentityNotificationRouteAckWrite as NotificationRouteAckWrite,
    IdentityNotificationRouteAlertRuleRow as NotificationRouteAlertRuleRow,
    IdentityNotificationRouteDigestRow as NotificationRouteDigestRow,
    IdentityNotificationRouteDigestViewRow as NotificationRouteDigestViewRow,
    IdentityNotificationRouteDigestWrite as NotificationRouteDigestWrite,
    IdentityNotificationRoutePatch as NotificationRoutePatch,
    IdentityNotificationRouteRow as NotificationRouteRow,
    IdentityNotificationRouteRuleLink as NotificationRouteRuleLink,
    IdentityNotificationRouteWrite as NotificationRouteWrite,
} from '@deployer/identity-contracts'
import type { PlatformSecret } from '@deployer/shared/core/modules/auth/orpc/secrets'
import type { StorageFailure } from '@deployer/shared/core/modules/database/storage-failure'
import type { ServiceClients } from '@deployer/shared/server'

import { callIdentityInternal } from '../../platform-audit/repositories/platform-internal.client'

export type {
    NotificationRouteAckRow,
    NotificationRouteAckViewRow,
    NotificationRouteAckWrite,
    NotificationRouteAlertRuleRow,
    NotificationRouteDigestRow,
    NotificationRouteDigestViewRow,
    NotificationRouteDigestWrite,
    NotificationRoutePatch,
    NotificationRouteRow,
    NotificationRouteRuleLink,
    NotificationRouteWrite,
}

export type NotificationRouteRepositoryShape = {
    readonly listRoutes: () => Effect.Effect<
        NotificationRouteRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findRoute: (
        id: string
    ) => Effect.Effect<
        NotificationRouteRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly createRoute: (
        input: NotificationRouteWrite
    ) => Effect.Effect<
        NotificationRouteRow,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly updateRoute: (
        id: string,
        patch: NotificationRoutePatch
    ) => Effect.Effect<
        NotificationRouteRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly deleteRoute: (
        id: string
    ) => Effect.Effect<boolean, StorageFailure, ServiceClients | PlatformSecret>
    readonly listRouteAlertRules: (
        routeId: string
    ) => Effect.Effect<
        NotificationRouteAlertRuleRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly replaceRouteAlertRules: (
        routeId: string,
        links: readonly NotificationRouteRuleLink[]
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly setEscalationBinding: (
        ruleId: string,
        escalationPolicyId: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly deleteEscalationBindingsForRules: (
        ruleIds: readonly string[]
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly createAck: (
        input: NotificationRouteAckWrite
    ) => Effect.Effect<
        NotificationRouteAckRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listPendingAcks: (
        limit: number
    ) => Effect.Effect<
        NotificationRouteAckViewRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly findAck: (
        id: string
    ) => Effect.Effect<
        NotificationRouteAckViewRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly acknowledgeAck: (
        id: string,
        acknowledgedBy: string,
        at: Date
    ) => Effect.Effect<
        NotificationRouteAckViewRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly cancelPendingAcksForResource: (
        resourceKey: string,
        at: Date
    ) => Effect.Effect<number, StorageFailure, ServiceClients | PlatformSecret>
    readonly createDigest: (
        input: NotificationRouteDigestWrite
    ) => Effect.Effect<
        NotificationRouteDigestRow | null,
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listDigests: (
        limit: number
    ) => Effect.Effect<
        NotificationRouteDigestViewRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly listDueDigests: (
        routeId: string | null,
        at: Date,
        limit: number
    ) => Effect.Effect<
        NotificationRouteDigestViewRow[],
        StorageFailure,
        ServiceClients | PlatformSecret
    >
    readonly markDigestFlushed: (
        id: string,
        at: Date
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly markDigestFailed: (
        id: string,
        reason: string
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly markDigestNotConfigured: (
        id: string,
        reason: string
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
    readonly markDigestSuppressed: (
        id: string,
        reason: string
    ) => Effect.Effect<void, StorageFailure, ServiceClients | PlatformSecret>
}

function routePatchInput(patch: NotificationRoutePatch) {
    return {
        ...(patch.name === undefined ? {} : { name: patch.name }),
        ...(patch.description === undefined
            ? {}
            : { description: patch.description }),
        ...(patch.enabled === undefined ? {} : { enabled: patch.enabled }),
        ...(patch.scope === undefined ? {} : { scope: patch.scope }),
        ...(patch.projectId === undefined
            ? {}
            : { projectId: patch.projectId }),
        ...(patch.serviceId === undefined
            ? {}
            : { serviceId: patch.serviceId }),
        ...(patch.environmentId === undefined
            ? {}
            : { environmentId: patch.environmentId }),
        ...(patch.eventTypes === undefined
            ? {}
            : { eventTypes: [...patch.eventTypes] }),
        ...(patch.severities === undefined
            ? {}
            : { severities: [...patch.severities] }),
        ...(patch.channelIds === undefined
            ? {}
            : { channelIds: [...patch.channelIds] }),
        ...(patch.cooldownSeconds === undefined
            ? {}
            : { cooldownSeconds: patch.cooldownSeconds }),
        ...(patch.escalationPolicyId === undefined
            ? {}
            : { escalationPolicyId: patch.escalationPolicyId }),
        ...(patch.acknowledgeWithinMinutes === undefined
            ? {}
            : { acknowledgeWithinMinutes: patch.acknowledgeWithinMinutes }),
        ...(patch.digestWindowMinutes === undefined
            ? {}
            : { digestWindowMinutes: patch.digestWindowMinutes }),
    }
}

export class NotificationRouteRepository extends Context.Service<
    NotificationRouteRepository,
    NotificationRouteRepositoryShape
>()('bff/NotificationRouteRepository') {
    static readonly live = class NotificationRouteRepositoryImpl implements NotificationRouteRepositoryShape {
        listRoutes(): ReturnType<
            NotificationRouteRepositoryShape['listRoutes']
        > {
            return callIdentityInternal((client) =>
                client
                    .listNotificationRoutes({})
                    .pipe(Effect.map((result) => [...result.routes]))
            )
        }
        findRoute(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['findRoute']> {
            return callIdentityInternal((client) =>
                client.findNotificationRoute({ id })
            )
        }
        createRoute(
            input: NotificationRouteWrite
        ): ReturnType<NotificationRouteRepositoryShape['createRoute']> {
            return callIdentityInternal((client) =>
                client.createNotificationRoute({
                    ...input,
                    eventTypes: [...input.eventTypes],
                    severities: [...input.severities],
                    channelIds: [...input.channelIds],
                })
            )
        }
        updateRoute(
            id: string,
            patch: NotificationRoutePatch
        ): ReturnType<NotificationRouteRepositoryShape['updateRoute']> {
            return callIdentityInternal((client) =>
                client.updateNotificationRoute({
                    id,
                    patch: routePatchInput(patch),
                })
            )
        }
        deleteRoute(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['deleteRoute']> {
            return callIdentityInternal((client) =>
                client
                    .deleteNotificationRoute({ id })
                    .pipe(Effect.map((result) => result.deleted))
            )
        }
        listRouteAlertRules(
            routeId: string
        ): ReturnType<NotificationRouteRepositoryShape['listRouteAlertRules']> {
            return callIdentityInternal((client) =>
                client
                    .listNotificationRouteAlertRules({ routeId })
                    .pipe(Effect.map((result) => [...result.rules]))
            )
        }
        replaceRouteAlertRules(
            routeId: string,
            links: readonly NotificationRouteRuleLink[]
        ): ReturnType<
            NotificationRouteRepositoryShape['replaceRouteAlertRules']
        > {
            return callIdentityInternal((client) =>
                client
                    .replaceNotificationRouteAlertRules({
                        routeId,
                        links: links.map((link) => ({ ...link })),
                    })
                    .pipe(Effect.asVoid)
            )
        }
        setEscalationBinding(
            ruleId: string,
            escalationPolicyId: string,
            at: Date
        ): ReturnType<
            NotificationRouteRepositoryShape['setEscalationBinding']
        > {
            return callIdentityInternal((client) =>
                client
                    .setNotificationRouteEscalationBinding({
                        ruleId,
                        escalationPolicyId,
                        at,
                    })
                    .pipe(Effect.asVoid)
            )
        }
        deleteEscalationBindingsForRules(
            ruleIds: readonly string[]
        ): ReturnType<
            NotificationRouteRepositoryShape['deleteEscalationBindingsForRules']
        > {
            if (ruleIds.length === 0) return Effect.void
            return callIdentityInternal((client) =>
                client
                    .deleteNotificationRouteEscalationBindings({
                        ruleIds: [...ruleIds],
                    })
                    .pipe(Effect.asVoid)
            )
        }
        createAck(
            input: NotificationRouteAckWrite
        ): ReturnType<NotificationRouteRepositoryShape['createAck']> {
            return callIdentityInternal((client) =>
                client.createNotificationRouteAck(input)
            )
        }
        listPendingAcks(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listPendingAcks']> {
            return callIdentityInternal((client) =>
                client
                    .listPendingNotificationRouteAcks({ limit })
                    .pipe(Effect.map((result) => [...result.acks]))
            )
        }
        findAck(
            id: string
        ): ReturnType<NotificationRouteRepositoryShape['findAck']> {
            return callIdentityInternal((client) =>
                client.findNotificationRouteAck({ id })
            )
        }
        acknowledgeAck(
            id: string,
            acknowledgedBy: string,
            at: Date
        ): ReturnType<NotificationRouteRepositoryShape['acknowledgeAck']> {
            return callIdentityInternal((client) =>
                client.acknowledgeNotificationRouteAck({
                    id,
                    acknowledgedBy,
                    at,
                })
            )
        }
        cancelPendingAcksForResource(
            resourceKey: string,
            at: Date
        ): ReturnType<
            NotificationRouteRepositoryShape['cancelPendingAcksForResource']
        > {
            return callIdentityInternal((client) =>
                client
                    .cancelPendingNotificationRouteAcks({ resourceKey, at })
                    .pipe(Effect.map((result) => result.cancelled))
            )
        }
        createDigest(
            input: NotificationRouteDigestWrite
        ): ReturnType<NotificationRouteRepositoryShape['createDigest']> {
            return callIdentityInternal((client) =>
                client.createNotificationRouteDigest({
                    ...input,
                    channelIds: [...input.channelIds],
                })
            )
        }
        listDigests(
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listDigests']> {
            return callIdentityInternal((client) =>
                client
                    .listNotificationRouteDigests({ limit })
                    .pipe(Effect.map((result) => [...result.digests]))
            )
        }
        listDueDigests(
            routeId: string | null,
            at: Date,
            limit: number
        ): ReturnType<NotificationRouteRepositoryShape['listDueDigests']> {
            return callIdentityInternal((client) =>
                client
                    .listDueNotificationRouteDigests({ routeId, at, limit })
                    .pipe(Effect.map((result) => [...result.digests]))
            )
        }
        markDigestFlushed(
            id: string,
            at: Date
        ): ReturnType<NotificationRouteRepositoryShape['markDigestFlushed']> {
            return callIdentityInternal((client) =>
                client
                    .markNotificationRouteDigestFlushed({ id, at })
                    .pipe(Effect.asVoid)
            )
        }
        markDigestFailed(
            id: string,
            reason: string
        ): ReturnType<NotificationRouteRepositoryShape['markDigestFailed']> {
            return callIdentityInternal((client) =>
                client
                    .markNotificationRouteDigestFailed({ id, reason })
                    .pipe(Effect.asVoid)
            )
        }
        markDigestNotConfigured(
            id: string,
            reason: string
        ): ReturnType<
            NotificationRouteRepositoryShape['markDigestNotConfigured']
        > {
            return callIdentityInternal((client) =>
                client
                    .markNotificationRouteDigestNotConfigured({ id, reason })
                    .pipe(Effect.asVoid)
            )
        }
        markDigestSuppressed(
            id: string,
            reason: string
        ): ReturnType<
            NotificationRouteRepositoryShape['markDigestSuppressed']
        > {
            return callIdentityInternal((client) =>
                client
                    .markNotificationRouteDigestSuppressed({ id, reason })
                    .pipe(Effect.asVoid)
            )
        }
    }
}
